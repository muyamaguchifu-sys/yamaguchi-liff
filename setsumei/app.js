// ==========================================
// 中山間直接支払制度（説明用） 活動記録 LIFF画面
//   （完成版）のトークでの質問と同じ順番・同じ項目を、1つの画面で入力する。
//   ?mode=photo … 写真を撮影する（ドライブに保存するだけ）
//   ?mock=1    … LINEなしで画面だけ確認する
// ==========================================
(() => {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const MOCK = new URLSearchParams(location.search).get('mock') === '1';
  const PHOTO_MAX = 3;
  const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ||
    new URLSearchParams(location.search).get('ios') === '1';
  const DONE_PREFIX = '【記録完了】';

  const PHOTO_INFO = {
    '集合写真': { title: '集合写真', hint: '撮影者以外の人の顔がわかるように撮影してください。3枚まで送れます。' },
    '写真(中)': { title: '活動中（作業中）の写真', hint: '作業している様子の写真です。集合写真を撮った人がうつるように撮影してください。3枚まで送れます。' },
    '写真(後)': { title: '活動後（完了）の写真', hint: '作業が終わったあとの写真です。3枚まで送れます。' }
  };

  const STEPS = ['photo:集合写真', 'date', 'farmer', 'other', 'activity', 'photo:写真(中)', 'photo:写真(後)', 'hours', 'confirm'];

  // ---------------- 状態 ----------------
  const S = {
    data: null,
    stepIndex: 0,
    returnToConfirm: false,
    submitting: false,
    uploading: 0,
    openCats: {},
    a: {
      photos: { '集合写真': [], '写真(中)': [], '写真(後)': [] },
      date: '',
      time: '',
      farmer: null,
      other: null,
      hours: '',
      act: { checked: {}, otherTexts: {} }
    }
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const app = $('#app');

  // 小さなDOMヘルパー（文字列は必ず textContent で入れる）
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.setAttribute('style', v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------------- 通信 ----------------
  function mockApi(action, body) {
    return new Promise(resolve => setTimeout(() => {
      if (action === 'init') {
        resolve({ ok: true, data: {
          hourOptions: ['0.5', '1', '1.5', '2', '2.5', '3', '4', '5', '6', '7', '8'],
          activityOptions: [
            { cat: '農用地の維持・管理活動', items: ['草刈り', '耕作放棄の防止', 'その他'] },
            { cat: '水路・農道の管理活動', items: ['水路の泥上げ', '農道の補修'] },
            { cat: '多面的機能の増進活動', items: ['周辺林地の下草刈り', '景観作物の作付け'] }
          ]
        } });
      } else if (action === 'uploadPhoto') {
        resolve({ ok: true, url: 'https://drive.google.com/file/d/mock/view' });
      } else {
        console.log('submit', body);
        resolve({ ok: true, no: 12 });
      }
    }, 400));
  }

  async function api(action, payload) {
    const body = Object.assign({ liffAction: action, idToken: MOCK ? '' : liff.getIDToken() }, payload || {});
    if (MOCK) return mockApi(action, body);
    let res;
    try {
      // Content-Type を付けない（text/plain）ことで、GASでも CORS の事前確認なしで送れる
      res = await fetch(CFG.GAS_URL, { method: 'POST', body: JSON.stringify(body) });
    } catch (e) {
      throw new Error('通信できませんでした。電波の良いところで、もう一度お試しください。');
    }
    let json;
    try { json = await res.json(); } catch (e) { throw new Error('サーバーから正しい返事がありませんでした。'); }
    if (!json.ok) throw new Error(json.error || 'エラーが発生しました。');
    return json;
  }

  // ---------------- 日付 ----------------
  const pad = n => String(n).padStart(2, '0');
  const W = '日月火水木金土';
  const nowTime = () => { const d = new Date(); d.setMinutes(Math.floor(d.getMinutes() / 5) * 5); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fmtTime = t => (t ? `${Number(t.split(':')[0])}:${t.split(':')[1]}` : '');
  const toYmd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  function fmtDate(s) {
    if (!s) return '';
    const d = parseYmd(s);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${W[d.getDay()]}）`;
  }

  // ---------------- 集計 ----------------
  function collectActivity() {
    const details = [];
    const others = [];
    let missingOther = false;
    S.data.activityOptions.forEach((c, ci) => {
      c.items.forEach((item, ii) => {
        const key = `${ci}_${ii}`;
        if (!S.a.act.checked[key]) return;
        details.push(item);
        if (item.includes('その他')) {
          const t = (S.a.act.otherTexts[key] || '').trim();
          if (t) others.push(t); else missingOther = true;
        }
      });
    });
    return { details, otherText: others.join('\n'), missingOther };
  }

  const donePhotos = key => S.a.photos[key].filter(p => p.status === 'done').map(p => p.url);
  const total = () => (S.a.farmer || 0) + (S.a.other || 0);

  // ---------------- 各ステップ ----------------
  function stepDef(id) {
    if (id.startsWith('photo:')) return photoStep(id.slice(6));
    return {
      date: dateStep(),
      farmer: countStep('farmer', '参加人数（農業者）', '活動に参加した農業者の人数です。'),
      other: countStep('other', '参加人数（農業者以外）', '農業者以外で参加した人の人数です。いなければ 0 のまま進んでください。'),
      activity: activityStep(),
      hours: hoursStep(),
      confirm: confirmStep()
    }[id];
  }

  // 写真
  function photoStep(key) {
    const info = PHOTO_INFO[key];
    return {
      title: info.title,
      nextLabel: () => (S.a.photos[key].length ? '次へ' : '写真なしで次へ'),
      validate() {
        const list = S.a.photos[key];
        if (list.some(p => p.status === 'uploading')) return '写真を送信中です。少しお待ちください。';
        if (list.some(p => p.status === 'error')) return '送信に失敗した写真があります。×で消してから進んでください。';
        return '';
      },
      render(body) {
        const list = S.a.photos[key];
        const onPick = e => { addPhotos(key, [...e.target.files]); e.target.value = ''; };
        const cameraInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: onPick });
        const albumInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: onPick });
        const buttons = h('div', { class: 'photo-buttons' });
        const grid = h('div', { class: 'photo-grid' });
        const draw = () => {
          const full = list.length >= PHOTO_MAX;
          buttons.replaceChildren(...(full
            ? [h('div', { class: 'photo-full' }, `写真は${PHOTO_MAX}枚までです。変えるときは × で消してください。`)]
            : [
              h('button', { class: 'photo-btn', onclick: () => cameraInput.click() },
                h('span', { class: 'photo-btn-icon' }, '📷'), h('span', {}, 'カメラで撮る')),
              h('button', { class: 'photo-btn sub', onclick: () => albumInput.click() },
                h('span', { class: 'photo-btn-icon' }, '🖼️'), h('span', {}, 'アルバムから選ぶ')),
              IS_IOS ? h('div', { class: 'photo-ios-hint' },
                h('span', { class: 'photo-ios-hint-icon' }, '👆'),
                h('span', {}, 'このあと出てくるメニューでは、いちばん上の', h('b', {}, '「写真ライブラリ」'), 'を押してください')) : null
            ].filter(Boolean)));
          grid.replaceChildren();
          list.forEach((p, i) => {
            grid.append(h('div', { class: 'photo' },
              h('img', { src: p.thumb, alt: '' }),
              p.status === 'uploading' ? h('div', { class: 'photo-overlay' }, h('div', { class: 'spinner' })) : null,
              p.status === 'error' ? h('div', { class: 'photo-overlay err' }, '送信失敗') : null,
              p.status !== 'uploading' ? h('button', {
                class: 'photo-del', 'aria-label': '写真を消す',
                onclick: () => { list.splice(i, 1); draw(); renderFooter(); }
              }, '×') : null
            ));
          });
          grid.style.display = list.length ? '' : 'none';
        };
        S.redrawPhotos = draw;
        draw();
        body.append(h('p', { class: 'hint' }, info.hint), buttons, grid, cameraInput, albumInput);
      }
    };
  }

  function addPhotos(key, files) {
    const list = S.a.photos[key];
    const room = PHOTO_MAX - list.length;
    if (files.length > room) toast(`写真は${PHOTO_MAX}枚までです。最初の${room}枚だけ追加します。`);
    files.slice(0, room).forEach(file => {
      const item = { thumb: URL.createObjectURL(file), status: 'uploading', url: '' };
      list.push(item);
      S.uploading++;
      resizeImage(file)
        .then(dataUrl => api('uploadPhoto', { key, dataUrl }))
        .then(res => { item.url = res.url; item.status = 'done'; })
        .catch(err => { item.status = 'error'; toast(err.message); })
        .finally(() => {
          S.uploading--;
          if (S.redrawPhotos && currentId() === 'photo:' + key) { S.redrawPhotos(); renderFooter(); }
        });
    });
    if (S.redrawPhotos) S.redrawPhotos();
    renderFooter();
  }

  function resizeImage(file, max = 1600, quality = 0.8) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像を読み込めませんでした。')); };
      img.src = url;
    });
  }

  // 活動日付と始めた時刻（日付は今日まで。大きなボタンで変える）
  function dateStep() {
    return {
      title: '活動日と始めた時刻',
      validate() {
        if (!S.a.date) return '日付を選んでください。';
        if (S.a.date > toYmd(new Date())) return '未来の日付は選べません。';
        if (!/^\d{2}:\d{2}$/.test(S.a.time)) return '始めた時刻を選んでください。';
        return '';
      },
      render(body) {
        if (!S.a.date) S.a.date = toYmd(new Date());
        if (!S.a.time) S.a.time = nowTime();
        const hourText = h('div', { class: 'dt-num' });
        const minText = h('div', { class: 'dt-num' });
        const updTime = () => {
          const [hh, mm] = S.a.time.split(':');
          hourText.textContent = String(Number(hh));
          minText.textContent = mm;
        };
        // 時・分は日付をまたがずに回す。分は5分ずつ
        const addHour = n => { const [hh, mm] = S.a.time.split(':').map(Number); S.a.time = `${pad((hh + n + 24) % 24)}:${pad(mm)}`; updTime(); };
        const addMin = n => { const [hh, mm] = S.a.time.split(':').map(Number); S.a.time = `${pad(hh)}:${pad((Math.round(mm / 5) * 5 + n + 60) % 60)}`; updTime(); };
        const stepper = (label, textEl, minus, plus) => h('div', { class: 'dt-stepper' },
          h('button', { class: 'dt-step-btn', 'aria-label': label + 'を減らす', onclick: minus }, '−'),
          h('div', { class: 'dt-val' }, textEl, h('div', { class: 'dt-unit' }, label)),
          h('button', { class: 'dt-step-btn', 'aria-label': label + 'を増やす', onclick: plus }, '＋'));
        const timeCard = h('div', { class: 'dt-card' },
          h('div', { class: 'dt-label' }, '始めた時刻（＋とーで変えられます）'),
          h('div', { class: 'dt-time' },
            stepper('時', hourText, () => addHour(-1), () => addHour(1)),
            h('div', { class: 'dt-colon' }, ':'),
            stepper('分', minText, () => addMin(-5), () => addMin(5))),
          h('button', { class: 'dt-now', onclick: () => { S.a.time = nowTime(); updTime(); } }, '🕒 今の時刻にする'));
        const dateText = h('div', { class: 'dt-date' });
        const todayBtn = h('button', { class: 'dt-day-btn today' }, '今日');
        const nextBtn = h('button', { class: 'dt-day-btn' }, '次の日 ▶');
        const upd = () => {
          const d = parseYmd(S.a.date);
          const today = parseYmd(toYmd(new Date()));
          const diff = Math.round((d - today) / 86400000);
          const rel = diff === 0 ? '（今日）' : diff === -1 ? '（昨日）' : '';
          dateText.textContent = `${d.getMonth() + 1}月${d.getDate()}日（${W[d.getDay()]}）${rel}`;
          todayBtn.disabled = diff === 0;
          nextBtn.disabled = diff >= 0;
        };
        const shift = n => { const d = parseYmd(S.a.date); d.setDate(d.getDate() + n); if (toYmd(d) <= toYmd(new Date())) S.a.date = toYmd(d); upd(); };
        todayBtn.onclick = () => { S.a.date = toYmd(new Date()); upd(); };
        nextBtn.onclick = () => shift(1);
        body.append(
          h('p', { class: 'hint' }, '活動した日と、始めた時刻を選んでください。'),
          h('div', { class: 'dt-card' },
            h('div', { class: 'dt-label' }, '日にち'),
            dateText,
            h('div', { class: 'dt-days' },
              h('button', { class: 'dt-day-btn', onclick: () => shift(-1) }, '◀ 前の日'),
              todayBtn,
              nextBtn)),
          timeCard);
        upd();
        updTime();
      }
    };
  }

  // 人数（＋−ボタンと、よく使う人数のボタン）
  function countStep(field, title, hint) {
    return {
      title,
      validate() {
        if (S.a[field] == null) S.a[field] = 0;
        if (field === 'other' && total() === 0) return '参加者が合計0人です。農業者の人数を確認してください。';
        return '';
      },
      render(body) {
        if (S.a[field] == null) S.a[field] = 0;
        const num = h('div', { class: 'dt-num' });
        const set = n => { S.a[field] = Math.max(0, Math.min(99, n)); upd(); };
        const quick = h('div', { class: 'choices two' });
        const upd = () => {
          num.textContent = String(S.a[field]);
          quick.replaceChildren(...[0, 1, 2, 3, 4, 5, 10, 15, 20, 30].map(n => h('button', {
            class: 'choice' + (S.a[field] === n ? ' selected' : ''),
            onclick: () => set(n)
          }, `${n}人`)));
        };
        body.append(
          h('p', { class: 'hint' }, hint),
          h('div', { class: 'dt-card' },
            h('div', { class: 'dt-label' }, '人数（＋とーで変えられます）'),
            h('div', { class: 'dt-time' },
              h('div', { class: 'dt-stepper' },
                h('button', { class: 'dt-step-btn', 'aria-label': '1人減らす', onclick: () => set(S.a[field] - 1) }, '−'),
                h('div', { class: 'dt-val' }, num, h('div', { class: 'dt-unit' }, '人')),
                h('button', { class: 'dt-step-btn', 'aria-label': '1人増やす', onclick: () => set(S.a[field] + 1) }, '＋')))),
          h('p', { class: 'hint' }, 'よく使う人数'),
          quick);
        upd();
      }
    };
  }

  // 活動時間（1つ選ぶとすぐ次へ）
  function hoursStep() {
    return {
      title: '活動時間',
      hideNextUntilAnswered: true,
      validate: () => (S.a.hours ? '' : '活動時間を選んでください。'),
      render(body) {
        body.append(h('p', { class: 'hint' }, '活動した時間（単位：時間）を選んでください。'),
          h('div', { class: 'choices two' },
            S.data.hourOptions.map(o => h('button', {
              class: 'choice' + (S.a.hours === o ? ' selected' : ''),
              onclick: () => { S.a.hours = o; render(); setTimeout(next, 180); }
            }, `${o}時間`))));
      }
    };
  }

  // 活動内容（完成版の「活動内容の選択」画面と同じ選択肢）
  function activityStep() {
    return {
      title: '活動内容',
      validate() {
        const r = collectActivity();
        if (!r.details.length) return '活動内容を1つ以上選んでください。';
        if (r.missingOther) return '「その他」を選んだときは、具体的な内容を入力してください。';
        return '';
      },
      render(body) {
        const opts = S.data.activityOptions;
        if (!opts.length) {
          body.append(h('p', { class: 'hint' }, '活動内容の選択肢が見つかりません。スプレッドシートの「選択肢」シートを確認してください。'));
          return;
        }
        body.append(h('p', { class: 'hint' }, '大項目をタップして開き、行った活動にチェックしてください。'));
        opts.forEach((c, ci) => {
          const countChecked = () => c.items.filter((_, ii) => S.a.act.checked[`${ci}_${ii}`]).length;
          const badge = h('span', { class: 'cat-badge' });
          const wrap = h('div', { class: 'cat' });
          const updHead = () => {
            const n = countChecked();
            badge.textContent = n ? `${n}` : '';
            badge.style.display = n ? '' : 'none';
            wrap.classList.toggle('has', n > 0);
          };
          const bodyEl = h('div', { class: 'cat-body' });
          c.items.forEach((item, ii) => {
            const key = `${ci}_${ii}`;
            const id = `act_${key}`;
            const isOther = item.includes('その他');
            const other = isOther ? h('input', {
              class: 'text act-other', type: 'text', placeholder: '【必須】具体的な内容',
              value: S.a.act.otherTexts[key] || '',
              oninput: e => { S.a.act.otherTexts[key] = e.target.value; }
            }) : null;
            if (other) other.style.display = S.a.act.checked[key] ? '' : 'none';
            bodyEl.append(h('div', { class: 'act-item' },
              h('input', {
                type: 'checkbox', id, checked: !!S.a.act.checked[key],
                onchange: e => {
                  if (e.target.checked) S.a.act.checked[key] = true; else delete S.a.act.checked[key];
                  if (other) other.style.display = e.target.checked ? '' : 'none';
                  updHead();
                }
              }),
              h('label', { for: id }, item)));
            if (other) bodyEl.append(other);
          });
          bodyEl.style.display = S.openCats[ci] ? '' : 'none';
          const arrow = h('span', {}, S.openCats[ci] ? '▲' : '▼');
          wrap.append(
            h('button', {
              class: 'cat-head',
              onclick: () => {
                S.openCats[ci] = !S.openCats[ci];
                bodyEl.style.display = S.openCats[ci] ? '' : 'none';
                arrow.textContent = S.openCats[ci] ? '▲' : '▼';
              }
            }, h('span', {}, c.cat, badge), arrow),
            bodyEl);
          updHead();
          body.append(wrap);
        });
      }
    };
  }

  // 確認
  function actText() {
    const act = collectActivity();
    let t = act.details.filter(d => !d.includes('その他')).join('、');
    if (act.otherText) t += (t ? '\n' : '') + 'その他：' + act.otherText;
    return t;
  }
  function summaryRows() {
    const photoText = key => { const n = donePhotos(key).length; return n ? `${n}枚` : 'なし'; };
    return [
      ['集合写真', photoText('集合写真'), 'photo:集合写真'],
      ['活動日', fmtDate(S.a.date), 'date'],
      ['始めた時刻', fmtTime(S.a.time), 'date'],
      ['農業者', `${S.a.farmer || 0}人`, 'farmer'],
      ['農業者以外', `${S.a.other || 0}人`, 'other'],
      ['活動内容', actText() || '（選択なし）', 'activity'],
      ['活動中の写真', photoText('写真(中)'), 'photo:写真(中)'],
      ['活動後の写真', photoText('写真(後)'), 'photo:写真(後)'],
      ['活動時間', S.a.hours ? `${S.a.hours}時間` : '', 'hours']
    ];
  }

  function confirmStep() {
    return {
      title: 'この内容で記録しますか？',
      nextLabel: () => (S.submitting ? '記録中…' : 'この内容で記録する'),
      render(body) {
        body.append(h('p', { class: 'hint' }, '内容を確認して、下の「この内容で記録する」を押してください。'),
          h('div', { class: 'summary' }, summaryRows().map(([k, v, stepId]) => h('div', { class: 'sum-row' },
            h('div', { class: 'sum-key' }, k),
            h('div', { class: 'sum-val' }, v || '―'),
            h('button', { class: 'sum-edit', onclick: () => jumpTo(stepId) }, '修正')))));
      }
    };
  }

  // ---------------- 画面の切り替え ----------------
  const currentId = () => STEPS[S.stepIndex];
  let footerEl = null;

  function render() {
    const def = stepDef(currentId());
    S.redrawPhotos = null;
    const body = h('main', { class: 'body' });
    footerEl = h('footer', { class: 'foot' });
    app.replaceChildren(
      h('header', { class: 'top' },
        h('div', { class: 'top-row' },
          h('span', { class: 'mode-tag' }, '活動報告'),
          h('span', {}, `${S.stepIndex + 1} / ${STEPS.length}`)),
        h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: `width:${((S.stepIndex + 1) / STEPS.length) * 100}%` })),
        h('h1', { class: 'q' }, def.title)),
      body,
      footerEl);
    def.render(body);
    renderFooter();
  }

  function renderFooter() {
    if (!footerEl) return;
    const def = stepDef(currentId());
    const isConfirm = currentId() === 'confirm';
    let label = def.nextLabel ? def.nextLabel() : '次へ';
    if (S.returnToConfirm && !isConfirm) label = '確認画面へ戻る';
    const back = h('button', { class: 'btn btn-back', onclick: back_ }, S.stepIndex === 0 ? 'やめる' : '戻る');
    const nextBtn = h('button', { class: 'btn btn-next', disabled: S.submitting, onclick: isConfirm ? submit : next },
      S.submitting ? h('span', { class: 'spinner', style: 'border-top-color:#fff' }) : null, label);
    const showNext = isConfirm || !def.hideNextUntilAnswered || !def.validate() || S.returnToConfirm;
    footerEl.replaceChildren(back, showNext ? nextBtn : h('div', { style: 'flex:1' }));
  }

  function next() {
    const def = stepDef(currentId());
    const err = def.validate ? def.validate() : '';
    if (err) { toast(err); return; }
    if (S.returnToConfirm) {
      S.returnToConfirm = false;
      S.stepIndex = STEPS.length - 1;
    } else if (S.stepIndex < STEPS.length - 1) {
      S.stepIndex++;
    }
    render();
  }

  function back_() {
    if (S.submitting) return;
    if (S.stepIndex === 0) {
      if (window.confirm('入力をやめて閉じますか？')) closeApp();
      return;
    }
    S.returnToConfirm = false;
    S.stepIndex--;
    render();
  }

  function jumpTo(stepId) {
    const i = STEPS.indexOf(stepId);
    if (i < 0) return;
    S.stepIndex = i;
    S.returnToConfirm = true;
    render();
  }

  function closeApp() {
    if (!MOCK && liff.isInClient()) liff.closeWindow();
    else { S.stepIndex = 0; render(); }
  }

  // ---------------- 記録 ----------------
  function buildAnswers() {
    const photos = {};
    Object.keys(S.a.photos).forEach(k => { photos[k] = donePhotos(k); });
    const act = collectActivity();
    return {
      photos,
      date: S.a.date,
      time: S.a.time,
      farmer: S.a.farmer || 0,
      other: S.a.other || 0,
      details: act.details,
      otherText: act.otherText,
      hours: S.a.hours
    };
  }

  function doneMessage(no) {
    return `${DONE_PREFIX}活動報告 No.${no}\n` +
      `日時：${fmtDate(S.a.date)} ${fmtTime(S.a.time)}〜\n` +
      `時間：${S.a.hours}時間\n` +
      `参加：農業者${S.a.farmer || 0}人・農業者以外${S.a.other || 0}人\n` +
      `内容：${actText()}`;
  }

  async function submit() {
    if (S.submitting) return;
    if (S.uploading) { toast('写真を送信中です。少しお待ちください。'); return; }
    S.submitting = true;
    renderFooter();
    let no;
    try {
      const res = await api('submit', { answers: buildAnswers() });
      no = res.no;
    } catch (err) {
      S.submitting = false;
      renderFooter();
      alert('記録できませんでした。\n\n' + err.message);
      return;
    }

    app.replaceChildren(h('div', { class: 'center-screen' },
      h('div', { class: 'done-mark' }, '✓'),
      h('h2', {}, '記録しました'),
      h('p', {}, `活動報告 No.${no}`),
      h('p', { class: 'hint' }, 'まもなくトーク画面に戻ります')));

    try {
      if (!MOCK && liff.isInClient()) {
        await liff.sendMessages([{ type: 'text', text: doneMessage(no) }]);
      }
    } catch (e) {
      // トーク以外から開いた場合などは送れないが、記録はできているので閉じる
      console.warn(e);
    }
    setTimeout(() => {
      if (!MOCK && liff.isInClient()) liff.closeWindow();
      else app.replaceChildren(h('div', { class: 'center-screen' },
        h('div', { class: 'done-mark' }, '✓'), h('h2', {}, '記録しました'),
        h('p', {}, `活動報告 No.${no}`),
        h('p', { class: 'hint' }, 'この画面は閉じて大丈夫です')));
    }, 1200);
  }

  // ---------------- 写真を撮影する（リッチメニューから ?mode=photo） ----------------
  //   撮った写真はドライブに保存するだけ（活動記録には入らない）
  function renderPhotoOnly() {
    const shots = [];
    let busy = 0;
    const onPick = e => { addShots([...e.target.files]); e.target.value = ''; };
    const cameraInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: onPick });
    const albumInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: onPick });
    const grid = h('div', { class: 'photo-grid' });
    const status = h('p', { class: 'hint', style: 'text-align:center;font-weight:bold' });

    const draw = () => {
      grid.replaceChildren(...shots.map(p => h('div', { class: 'photo' },
        h('img', { src: p.thumb, alt: '' }),
        p.status === 'uploading' ? h('div', { class: 'photo-overlay' }, h('div', { class: 'spinner' })) : null,
        p.status === 'error' ? h('div', { class: 'photo-overlay err' }, '保存失敗') : null)));
      grid.style.display = shots.length ? '' : 'none';
      const done = shots.filter(p => p.status === 'done').length;
      status.textContent = busy ? `保存しています…（${done}枚 保存ずみ）` : done ? `📸 ${done}枚 ドライブに保存しました` : '';
    };
    const addShots = files => {
      files.forEach(file => {
        const item = { thumb: URL.createObjectURL(file), status: 'uploading' };
        shots.push(item);
        busy++;
        resizeImage(file)
          .then(dataUrl => api('uploadPhoto', { key: '単発写真', dataUrl }))
          .then(() => { item.status = 'done'; })
          .catch(err => { item.status = 'error'; toast(err.message); })
          .finally(() => { busy--; draw(); });
      });
      draw();
    };
    const close = () => {
      if (busy) { toast('写真を保存中です。少しお待ちください。'); return; }
      if (!MOCK && liff.isInClient()) liff.closeWindow();
      else toast('この画面は閉じて大丈夫です');
    };

    draw();
    app.replaceChildren(
      h('header', { class: 'top' }, h('h1', { class: 'q' }, '写真を撮影する')),
      h('main', { class: 'body' },
        h('p', { class: 'hint' }, '撮った写真はドライブに保存されます。（活動の記録には入りません。記録するときは「活動を記録する」から写真を選んでください）'),
        h('div', { class: 'photo-buttons' },
          h('button', { class: 'photo-btn', onclick: () => cameraInput.click() },
            h('span', { class: 'photo-btn-icon' }, '📷'), h('span', {}, 'カメラで撮る')),
          h('button', { class: 'photo-btn sub', onclick: () => albumInput.click() },
            h('span', { class: 'photo-btn-icon' }, '🖼️'), h('span', {}, 'アルバムから選ぶ')),
          IS_IOS ? h('div', { class: 'photo-ios-hint' },
            h('span', { class: 'photo-ios-hint-icon' }, '👆'),
            h('span', {}, 'アルバムのときは、このあと出てくるメニューのいちばん上の', h('b', {}, '「写真ライブラリ」'), 'を押してください')) : null),
        status, grid, cameraInput, albumInput),
      h('footer', { class: 'foot' }, h('button', { class: 'btn btn-next', onclick: close }, '閉じる')));
  }

  function renderError(msg) {
    app.replaceChildren(h('div', { class: 'center-screen' },
      h('h2', {}, '開けませんでした'),
      h('p', {}, msg),
      h('button', { class: 'btn btn-next', style: 'flex:0;padding:14px 28px', onclick: () => location.reload() }, 'もう一度読み込む')));
  }

  async function main() {
    try {
      if (!MOCK) {
        if (!CFG.LIFF_ID || CFG.LIFF_ID.includes('ここに')) throw new Error('LIFF ID が設定されていません（config.js）。');
        await liff.init({ liffId: CFG.LIFF_ID });
        if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return; }
      }

      // liff.init のあとで URL を読む（liff.state 経由で ?mode= が付く）
      if (new URLSearchParams(location.search).get('mode') === 'photo') { renderPhotoOnly(); return; }

      const res = await api('init');
      S.data = res.data;
      S.stepIndex = 0;
      render();
    } catch (err) {
      renderError(err.message || String(err));
    }
  }

  main();
})();

// PJ予算管理アプリの案件の数字 → 案件進捗シート「2026年度全案件管理」へ、自動で入れる。
// 「案件進捗・VC依頼表」のシートで、拡張機能 → Apps Script に、新しいファイル（例：AppToSheet.gs）を作って貼る。
// 既存のコードと名前がぶつからないよう、関数・定数は、すべて AS_ / as から始めている。onOpen は作らない。
//
// 使い方
//  1) スクリプトのプロパティ（プロジェクトの設定 → スクリプト プロパティ）に、次の2つを入れる
//       AS_APP_URL   = https://bns-pj.vercel.app
//       AS_SECRET    = Vercelに登録した PJB_SYNC_SECRET と同じ文字列（チャットには貼らないこと）
//  2) シートに「アプリ連携_対応表」のタブを作り、対応表（app-to-sheet-mapping.tsv）を A1 から貼る
//  3) エディタで asDryRun を実行する → 「アプリ連携_確認」のタブに、「書くとこうなる」が出る（シートは変わらない）
//  4) 確認して問題がなければ、asApply を実行する → 実際に書き込む
//  5) 自動にするとき：asAutoSetup を1回実行する（10分ごとに asApply が動く）

const AS_SHEET = '2026年度全案件管理';
const AS_MAP_SHEET = 'アプリ連携_対応表';
const AS_LOG_SHEET = 'アプリ連携_確認';
const AS_FROM = '2026-04';   // 取り込む売上月の範囲（年度の始まり）
const AS_TO = '2027-03';     // 〃（年度の終わり）
const AS_ROW_STATUS = 2;     // ステータス
const AS_ROW_MONTH = 5;      // 売上月（「4月」の形）
const AS_ROW_LABELS = { 18: 'FFE・OSE（売上）', 19: '設計デザイン（売上）', 20: '予備予算（売上）', 21: 'PM利益(目標)（売上）', 22: 'その他（売上）',
  24: 'FFE（原価）', 25: '追加工事（原価）', 26: '社外設計デザイン（原価）', 27: '分離発注（原価）', 28: 'その他（原価）' };
const AS_STATUSES = ['未着手', '進行中', '完了'];

function asDryRun() { asRun_(false); }
function asApply() { asRun_(true); }

// 10分ごとの自動実行を登録する（1回だけ実行）
function asAutoSetup() {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'asApply'; }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('asApply').timeBased().everyMinutes(10).create();
}
// 自動実行を止める
function asAutoStop() {
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'asApply'; }).forEach(function (t) { ScriptApp.deleteTrigger(t); });
}

function asColIndex_(letters) {   // 'A'→1, 'AT'→46
  let n = 0;
  String(letters).trim().toUpperCase().split('').forEach(function (ch) { n = n * 26 + (ch.charCodeAt(0) - 64); });
  return n;
}
function asNum_(v) { const n = Number(v); return isFinite(n) ? n : 0; }
// セルの式に、他のセルへの参照（A1など）が入っていたら、数式として扱う。「=7200000-6799000」のような数字だけの式は、手入力と同じ
function asHasRef_(f) { return typeof f === 'string' && f.charAt(0) === '=' && /[A-Za-z]{1,3}\$?\d+/.test(f.replace(/"[^"]*"/g, '')); }

function asFetch_() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('AS_APP_URL'), secret = props.getProperty('AS_SECRET');
  if (!url || !secret) throw new Error('スクリプトのプロパティに AS_APP_URL と AS_SECRET を入れてください');
  const res = UrlFetchApp.fetch(url.replace(/\/+$/, '') + '/api/pjb/sheet-export?from=' + AS_FROM + '&to=' + AS_TO, {
    method: 'get', headers: { 'x-pjb-sync-secret': secret }, muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('アプリが応答しませんでした（' + res.getResponseCode() + '）：' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}

function asRun_(apply) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('別の処理が動いています。少し待ってください');
  try {
    const ss = SpreadsheetApp.getActive();
    const sheet = ss.getSheetByName(AS_SHEET), mapSheet = ss.getSheetByName(AS_MAP_SHEET);
    if (!sheet) throw new Error('「' + AS_SHEET + '」のタブが見つかりません');
    if (!mapSheet) throw new Error('「' + AS_MAP_SHEET + '」のタブがありません（対応表を貼ってください）');

    const data = asFetch_();
    const byId = {};
    data.projects.forEach(function (p) { byId[p.id] = p; });

    // 対応表：列 / 案件ID / 案件名（参考） / 担当する行 / 備考
    const mapRows = mapSheet.getDataRange().getValues().slice(1).filter(function (r) { return r[0] && r[1]; });
    const lastCol = sheet.getLastColumn();
    const values = sheet.getRange(1, 1, 30, lastCol).getValues();
    const formulas = sheet.getRange(1, 1, 30, lastCol).getFormulas();

    const log = [['結果', '列', '案件名（アプリ）', '行', '項目', '今のシートの値', 'アプリの値', '補足']];
    let willWrite = 0, skipped = 0, same = 0;
    const seen = {};

    mapRows.forEach(function (m) {
      const colLetter = String(m[0]).trim(), pid = String(m[1]).trim();
      const rowsOwned = String(m[3] === undefined ? '' : m[3]).split(/[,、\s]+/).filter(Boolean).map(Number);
      const p = byId[pid];
      const c = asColIndex_(colLetter);
      seen[pid] = true;
      if (!p) { log.push(['アプリに案件がない', colLetter, m[2], '', '', '', '', 'アプリでこの案件が、削除されたか、売上月が範囲外です']); skipped++; return; }

      const consider = function (row, label, cur, next, kind) {
        const f = formulas[row - 1][c - 1];
        const same_ = (kind === 'text') ? String(cur) === String(next) : asNum_(cur) === asNum_(next);
        if (same_) { same++; return; }
        if (asHasRef_(f)) { log.push(['数式のためスキップ', colLetter, p.name, row, label, cur, next, f]); skipped++; return; }
        log.push([apply ? '書き込みました' : '書く予定', colLetter, p.name, row, label, cur === '' ? '（空）' : cur, next === '' ? '（空）' : next, '']);
        willWrite++;
        if (apply) sheet.getRange(row, c).setValue(next);
      };

      // ステータス・売上月（その列の担当に関係なく、対応表にある列すべてに書く）
      if (AS_STATUSES.indexOf(p.status) >= 0) consider(AS_ROW_STATUS, 'ステータス', values[AS_ROW_STATUS - 1][c - 1], p.status, 'text');
      if (p.sales_month) consider(AS_ROW_MONTH, '売上月', values[AS_ROW_MONTH - 1][c - 1], Number(p.sales_month.slice(5, 7)) + '月', 'text');
      // 内訳の行（担当する行だけ）
      rowsOwned.forEach(function (row) {
        const isSales = row <= 22;
        const next = (isSales ? p.sales_by_row : p.cost_by_row)[String(row)] || 0;
        const cur = values[row - 1][c - 1];
        consider(row, AS_ROW_LABELS[row] || '', cur, next === 0 ? '' : next, 'num');
      });
    });

    // アプリにあるが、対応表にない案件（シートに列を足す必要がある）
    data.projects.forEach(function (p) {
      if (!seen[p.id] && (p.status !== '未着手') && (p.sales || p.cost)) {
        log.push(['対応表にない案件', '', p.name + (p.period_no ? ' ' + p.period_no + '期' : ''), '', '', '', '売上 ' + p.sales + ' / 原価 ' + p.cost, p.business + ' ' + p.sales_month + '：シートに列を足して、対応表に1行足してください']);
      }
    });

    let logSheet = ss.getSheetByName(AS_LOG_SHEET);
    if (!logSheet) logSheet = ss.insertSheet(AS_LOG_SHEET);
    logSheet.clear();
    logSheet.getRange(1, 1, log.length, log[0].length).setValues(log);
    logSheet.getRange(1, 1, 1, log[0].length).setFontWeight('bold');
    logSheet.setFrozenRows(1);
    logSheet.getRange(log.length + 2, 1).setValue((apply ? '実行' : '確認のみ（書き込んでいません）') + '：' + new Date().toLocaleString('ja-JP') +
      ' ／ 書く' + willWrite + '件・数式でスキップ' + skipped + '件・同じ' + same + '件');
  } finally {
    lock.releaseLock();
  }
}

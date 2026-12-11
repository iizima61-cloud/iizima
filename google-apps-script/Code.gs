/**
 * iizima 見積もり診断アプリ - 相談フォーム受信スクリプト
 *
 * このファイルをGoogle Apps Scriptに貼り付けてウェブアプリとしてデプロイすると、
 * アプリの「専門家に相談する」フォームから送信された内容が
 * このスプレッドシートの「診断依頼」シートに自動で追加され、
 * 下記 NOTIFY_EMAIL 宛にお知らせメールが届きます。
 *
 * セットアップ手順は SETUP_GOOGLE_SHEETS.md を参照してください。
 */

// 新しい相談が届いたときに通知メールを送る宛先。不要な場合は空文字 '' にする。
var NOTIFY_EMAIL = 'iizima.bousui@outlook.jp';

// このスクリプトの版。ブラウザでデプロイURLを開くと表示される（貼り替え忘れの確認用）。
var SCRIPT_VERSION = '2026-12-11';

// 送り先のスプレッドシート「iizima診断依頼」のID。
// スプレッドシートの「拡張機能」→「Apps Script」から作ったスクリプトならこのIDは使われないが、
// 単独で作ったスクリプト（シートとつながっていない）でも同じシートに書き込めるようにしておく。
var SPREADSHEET_ID = '16BIUAqgaCQd0CcIo6OBLLghE42Wn0w3MocHvMUCoujk';

// アプリから届く流入元（?from=...）を、シートとメールに書く日本語名に直す。
var SOURCE_LABELS = {
  gbp: 'Googleプロフィール投稿',
  google_ads: 'Google広告',
  hp: 'ホームページ',
  direct: '直接・不明'
};

function sourceLabel(source) {
  if (!source) return '';
  return SOURCE_LABELS[source] || String(source);
}

function jsonOutput(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ブラウザでデプロイURLを開くだけで「動いているか」を確認できるようにする。
function doGet(e) {
  return jsonOutput({ result: 'alive', version: SCRIPT_VERSION });
}

function getSpreadsheet() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(SPREADSHEET_ID);
}

function doPost(e) {
  try {
    var sheetName = '診断依頼';
    var ss = getSpreadsheet();
    var sheet = ss.getSheetByName(sheetName) || ss.insertSheet(sheetName);

    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        '受信日時', 'お名前', '電話番号/メール', 'スコア', '判定',
        '見積提示額(万円)', '適正相場(万円)', '工事内容', '相談内容', 'ご質問・ご要望',
        '屋根塗装用メーカー', '屋根塗装用商品名', '外壁塗装用メーカー', '外壁塗装用商品名',
        '流入元'
      ]);
    }
    // 以前から使っているシートには右端の見出しが無いので、空いていれば足す（既存の列はずらさない・消さない）。
    var extraHeaders = { 13: '外壁塗装用メーカー', 14: '外壁塗装用商品名', 15: '流入元' };
    for (var col in extraHeaders) {
      var cell = sheet.getRange(1, Number(col));
      if (cell.getValue() === '') cell.setValue(extraHeaders[col]);
    }

    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('送信内容が空です');
    }
    var data = JSON.parse(e.postData.contents);
    var source = sourceLabel(data.source);

    sheet.appendRow([
      new Date(),
      data.name || '',
      data.contact || '',
      data.score || '',
      data.level === 'market' ? '相場確認（見積書なし）' : (data.level || ''),
      data.priceMan || '見積書なし',
      (data.expectedMin || '') + '〜' + (data.expectedMax || ''),
      data.scopeSummary || '',
      (data.topics && data.topics.length) ? data.topics.join('、') : '',
      data.memo || '',
      data.roofManufacturer || '',
      data.roofProduct || '',
      data.manufacturer || '',
      data.product || '',
      source
    ]);

    // 行はもう保存できているので、メールだけ失敗しても「受け付けた」と返す（お客様の二重送信を防ぐ）。
    // メールの失敗は Apps Script の「実行数」に記録される。
    var mailStatus = 'skipped';
    if (NOTIFY_EMAIL) {
      try {
        sendNotifyEmail(data, source);
        mailStatus = 'sent';
      } catch (mailErr) {
        console.error('通知メールの送信に失敗: ' + mailErr);
        mailStatus = 'error: ' + String(mailErr && mailErr.message ? mailErr.message : mailErr);
      }
    }

    return jsonOutput({ result: 'ok', mail: mailStatus });
  } catch (err) {
    // エラーのときもHTMLのエラーページではなくJSONで返す（アプリ側で原因を確認できるように）。
    console.error(err);
    return jsonOutput({ result: 'error', message: String(err && err.message ? err.message : err) });
  }
}

function sendNotifyEmail(data, source) {
  var subject = '【iizima診断アプリ】新しい相談が届きました（' + (data.name || '名前未入力') + '様）';

  // 屋根塗装用のメーカー・商品名は、どちらも記載がない場合は行ごと省略する。
  var wallPaintLine = '';
  if (data.manufacturer || data.product) {
    wallPaintLine = '外壁塗装塗料　：' + (data.manufacturer || '（メーカー不明）') +
      (data.product ? '　' + data.product : '') + '\n';
  }
  var roofPaintLine = '';
  if (data.roofManufacturer || data.roofProduct) {
    roofPaintLine = '屋根塗装塗料　：' + (data.roofManufacturer || '（メーカー不明）') +
      (data.roofProduct ? '　' + data.roofProduct : '') + '\n';
  }

  var body =
    'iizima見積もり診断アプリから、新しい相談の連絡が届きました。\n\n' +
    'お名前　　　：' + (data.name || '') + '\n' +
    '連絡先　　　：' + (data.contact || '') + '\n' +
    '相談内容　　：' + ((data.topics && data.topics.length) ? data.topics.join('、') : '（なし）') + '\n' +
    'ご質問・要望：' + (data.memo || '（なし）') + '\n' +
    '流入元　　　：' + (source || '（不明）') + '\n\n' +
    '診断スコア　：' + (data.level === 'market' ? '（見積書なし・相場確認のみ）' : (data.score || '') + '点') + '\n' +
    '工事内容　　：' + (data.scopeSummary || '') + '\n' +
    wallPaintLine +
    roofPaintLine +
    '見積提示額　：' + (data.priceMan ? data.priceMan + '万円' : '見積書なし') + '\n' +
    '適正相場　　：' + (data.expectedMin || '') + '〜' + (data.expectedMax || '') + '万円\n\n' +
    '詳細はスプレッドシートの「診断依頼」シートをご確認ください。';

  MailApp.sendEmail(NOTIFY_EMAIL, subject, body);
}

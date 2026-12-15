/*
 * 講座管理用（155）ボタン押し間違い防止
 * プロセス管理のボタンを押したときに確認を出す。
 * 取り消せない操作（入金後のキャンセル＝自動返金、返金済みのキャンセル取り消し）は管理番号の入力が必要。
 * 日程変更は「同じ講習」の開催回以外を選んでいたら止める（GAS側でも同じチェックあり）。
 */
(function () {
  'use strict';
  var CANCELS = ['キャンセルにする', 'キャンセルにする（請求前）', 'キャンセルにする（再発行中）', 'キャンセルにする（入金後）'];

  function v(r, f) { return r[f] ? r[f].value : ''; }
  function yen(n) { return Number(n || 0).toLocaleString('ja-JP') + '円'; }
  function typed(no, msg) {
    var s = window.prompt(msg + '\n\n実行する場合は、確認のため管理番号「' + no + '」を入力してください。');
    if (s === null) return false;
    if (s.trim() !== no) { window.alert('管理番号が一致しないため、中止しました。'); return false; }
    return true;
  }

  kintone.events.on('app.record.detail.process.proceed', function (e) {
    var a = e.action.value;
    var r = e.record;
    var no = v(r, 'management_no');
    var ok = true;

    if (CANCELS.indexOf(a) !== -1) {
      var all = v(r, 'cancel_scope') === '同じ申込すべて';
      var scope = all ? '同じ申込のすべての講習（グループID ' + v(r, 'group_id') + '）' : 'この講習のみ（' + no + '）';
      var msg = '【確認】本当にキャンセルしますか？\n\n対象：' + scope + '\n開催回：' + v(r, 'event_key') + '\n人数：' + v(r, 'people') + '名\n';
      if (a === 'キャンセルにする（入金後）') {
        var amount = v(r, 'refund_amount') ? '指定額 ' + yen(v(r, 'refund_amount'))
          : 'この講習の代金 ' + yen(v(r, 'all_price')) + (all ? '＋同じ申込のほかの講習の代金' : '');
        msg += '\n入金済みのため、Stripeで自動的に返金されます（' + amount + '）。\n返金は元に戻せません。';
        ok = typed(no, msg);
      } else {
        msg += '\nお客様にキャンセル完了メールが送られます。';
        ok = window.confirm(msg);
      }
    } else if (a === 'キャンセルを取り消す') {
      if (v(r, 'stripe_refund_id')) {
        ok = typed(no, '【確認】この申込はすでに返金済みです（' + v(r, 'stripe_refund_id') + '）。\n' +
          '取り消すと「申込受付」に戻り、請求は最初からやり直しになります（返金は戻りません）。\n本当に取り消しますか？');
      } else {
        ok = window.confirm('【確認】キャンセルを取り消して「申込受付」に戻しますか？\n（請求は最初からやり直しになります）');
      }
    } else if (a === '入金を確認した') {
      ok = window.confirm('【確認】「入金を確認した」は、Stripeを通さずに入金されたとき（現金・直接の振込など）だけ押してください。\n' +
        'Stripeでのお支払いは自動で反映されるので、押す必要はありません。\n\n' + no + ' を入金済にしますか？');
    } else if (a === '日程を変更する') {
      var to = v(r, 'new_event_key');
      if (!to) { e.error = '「日程変更先」で開催回を選んでから押してください。'; return e; }
      var course = to.split('｜')[2] || '';
      var mine = v(r, 'course_type');
      if (course.indexOf(mine + '（') !== 0) {
        e.error = '同じ講習の開催回だけ選べます。この申込：' + mine + '／選んだ開催回：' + course + '。「日程変更先」を選び直してください。';
        return e;
      }
      ok = window.confirm('【確認】日程を変更しますか？\n\n今　　：' + v(r, 'event_key') + '\n変更先：' + to + '\n人数　：' + v(r, 'people') + '名\n\nお客様に日程変更完了メールが送られます。');
    } else if (a === '請求書を再発行する') {
      ok = window.confirm('【確認】請求書を作り直して、お客様に再送しますか？\n（今の請求書は無効になります）');
    } else if (a === '請求書を送る') {
      ok = window.confirm('【確認】' + no + ' の請求書をお客様に送りますか？\n（同じ申込のほかの講習もまとめて送られます）');
    }

    if (!ok) return false;
    return e;
  });
})();

/* Styled confirmation dialog (replaces window.confirm for the new destructive actions).
 * VBConfirm.ask({ title, body (HTML-escaped text or {html}), ok, cancel, danger, checkbox:{label}, details:[strings] })
 *   -> Promise<false | {checked}>.  Esc / backdrop / Cancel = false. Cancel is the default focus so Enter never deletes. */
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  window.VBConfirm = {
    ask(o) {
      return new Promise(resolve => {
        const d = document.createElement('dialog');
        d.className = 'vbdlg' + (o.danger ? ' vbdlg--danger' : '');
        d.setAttribute('aria-labelledby', 'vbdlg-t');
        d.innerHTML = '<form method="dialog"><h2 id="vbdlg-t">' + esc(o.title) + '</h2>' +
          (o.body ? '<p>' + esc(o.body) + '</p>' : '') +
          (o.details && o.details.length ? '<ul>' + o.details.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
          (o.checkbox ? '<label class="check"><input type="checkbox" data-dlg-check> ' + esc(o.checkbox.label) + '</label>' : '') +
          '<div class="btn-row"><button class="btn btn--ghost" value="cancel" data-dlg-cancel>' + esc(o.cancel || 'Cancel') + '</button>' +
          '<button class="btn ' + (o.danger ? 'btn--danger' : '') + '" value="ok" data-dlg-ok>' + esc(o.ok || 'OK') + '</button></div></form>';
        const prev = document.activeElement;
        let result = false;
        d.addEventListener('close', () => { d.remove(); if (prev && prev.focus) try { prev.focus(); } catch (e) { /* gone */ } resolve(result); });
        d.addEventListener('click', e => { if (e.target === d) d.close(); });
        d.querySelector('[data-dlg-ok]').addEventListener('click', e => { e.preventDefault(); const c = d.querySelector('[data-dlg-check]'); result = { checked: !!(c && c.checked) }; d.close(); });
        d.querySelector('[data-dlg-cancel]').addEventListener('click', e => { e.preventDefault(); d.close(); });
        document.body.appendChild(d); d.showModal(); d.querySelector('[data-dlg-cancel]').focus();
      });
    },
  };
})();

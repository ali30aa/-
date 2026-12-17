'use strict';
/* وصلني — صفحات قانونية: يجلب إعدادات الدعم العامة ويحدّث الرقم والبريد.
 * بلا شبكة تبقى القيم الافتراضية المكتوبة في الصفحة (واتساب 07800546064). */
(() => {
  const DEFAULT_WHATSAPP = '07800546064';
  function whatsappParts(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (!digits) digits = DEFAULT_WHATSAPP;
    const intl = digits.startsWith('0') ? '964' + digits.slice(1) : digits;
    const local = intl.startsWith('964') && intl.length === 13
      ? '0' + intl.slice(3) : digits;
    return { local, url: 'https://wa.me/' + intl };
  }
  function setEmail(selector, email) {
    document.querySelectorAll(selector).forEach((el) => {
      if (!email) return;
      el.textContent = email;
      if (el.tagName === 'A') el.href = 'mailto:' + email;
      const wrap = el.closest('[data-email-wrap]');
      if (wrap) wrap.hidden = false;
    });
  }
  fetch('/api/public-settings', { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data) return;
      const s = data.settings || data || {};
      const wa = whatsappParts(s.supportWhatsapp);
      document.querySelectorAll('[data-support-whatsapp]').forEach((a) => {
        a.href = wa.url;
        a.target = '_blank';
        a.rel = 'noopener';
      });
      document.querySelectorAll('[data-support-whatsapp-number]').forEach((el) => {
        el.textContent = wa.local;
      });
      const supportEmail = String(s.supportEmail || '').trim();
      const privacyEmail = String(s.privacyEmail || '').trim();
      setEmail('[data-support-email]', supportEmail);
      setEmail('[data-privacy-email]', privacyEmail);
      /* بريد الخصوصية المضبوط (أو بريد الدعم عند غيابه) يحل محل المؤقت */
      const replacement = privacyEmail || supportEmail;
      if (replacement) setEmail('[data-temp-privacy-email]', replacement);
    })
    .catch(() => { /* الافتراضيات في الصفحة تبقى كما هي */ });
})();

/* SmolRoll: подстановка публичных реквизитов на правовых страницах. */
(function () {
  'use strict';

  var EMPTY_VALUE = 'Уточняется у продавца';
  var PUBLIC_SETTINGS = [
    'legal_name',
    'legal_inn',
    'legal_ogrn',
    'legal_address',
    'support_email',
    'support_phone',
    'shop_phone',
    'shop_address_1',
    'shop_address_2',
    'delivery_hours'
  ];

  function normalize(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }

  function applySettings(settings) {
    PUBLIC_SETTINGS.forEach(function (key) {
      var value = normalize(settings && settings[key]);
      var elements = document.querySelectorAll('[data-setting="' + key + '"]');

      Array.prototype.forEach.call(elements, function (element) {
        element.textContent = value || EMPTY_VALUE;
        element.classList.toggle('is-empty', !value);
      });
    });
  }

  function unwrapSettings(payload) {
    if (!payload || typeof payload !== 'object') return {};
    if (payload.settings && typeof payload.settings === 'object') return payload.settings;
    if (payload.data && payload.data.settings && typeof payload.data.settings === 'object') {
      return payload.data.settings;
    }
    if (payload.data && typeof payload.data === 'object') return payload.data;
    return payload;
  }

  async function loadPublicSettings() {
    applySettings({});

    try {
      var response = await fetch('/api/settings/public', {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store'
      });

      if (!response.ok) throw new Error('HTTP ' + response.status);
      var payload = await response.json();
      applySettings(unwrapSettings(payload));
    } catch (error) {
      /* Публичные страницы остаются читаемыми даже при недоступном API. */
      applySettings({});
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadPublicSettings, { once: true });
  } else {
    loadPublicSettings();
  }
}());

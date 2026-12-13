const locales = ['zh-TW', 'zh-CN', 'en', 'ja'];
const defaultLocale = 'zh-TW';
const catalogs = {
  'zh-CN': require('./zh-CN.json'),
  en: require('./en.json'),
  ja: require('./ja.json')
};

function translate(locale, message, ...values) {
  const catalog = Object.hasOwn(catalogs, locale) ? catalogs[locale] : undefined;
  const text = catalog && Object.hasOwn(catalog, message) ? catalog[message] : message;
  return text.replace(/\{(\d+)\}/g, (token, index) => values[Number(index)] === undefined ? token : String(values[Number(index)]));
}

module.exports = { locales, defaultLocale, translate };

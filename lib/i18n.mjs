/**
 * 归一化语言代码：目前支持简体中文（zh-CN）与英文（en）
 */
export function normalizeLanguage(lang) {
  const raw = String(lang || '').trim().toLowerCase();
  if (raw === 'en' || raw.startsWith('en-')) return 'en';
  return 'zh-CN';
}

const METRIC_LABELS = {
  'zh-CN': {
    effective: '有效 Token（推荐）',
    total: '总 Token',
    nonCache: '非缓存 Token'
  },
  en: {
    effective: 'Effective Tokens',
    total: 'Total Tokens',
    nonCache: 'Non-Cache Tokens'
  }
};

const POOL_LABELS = {
  'zh-CN': {
    combined: '双池综合',
    gemini: 'Gemini 周池',
    '3p': 'Claude / GPT 周池',
    argon: 'Argon 周池',
    other: '其他模型',
    all: '全部周池汇总'
  },
  en: {
    combined: 'Combined (All Pools)',
    gemini: 'Gemini Weekly',
    '3p': 'Claude / GPT Weekly',
    argon: 'Argon Weekly',
    other: 'Other Models',
    all: 'All Weekly Pools'
  }
};

export function getMetricLabel(metric = 'effective', lang = 'zh-CN') {
  const l = normalizeLanguage(lang);
  return METRIC_LABELS[l][metric] || METRIC_LABELS[l].effective;
}

export function getPoolLabel(poolKey = 'gemini', lang = 'zh-CN') {
  const l = normalizeLanguage(lang);
  return POOL_LABELS[l][poolKey] || poolKey;
}

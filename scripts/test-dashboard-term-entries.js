'use strict';
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const { dictionaries } = require('./term-pages');
const requests = [];
const c = vm.createContext({
  URL, console, Logger: { log() {} },
  Utilities: { DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
    computeDigest: (algo, value) => Array.from(crypto.createHash(algo).update(value).digest(), n => n > 127 ? n - 256 : n) },
  AnalyticsData: { Properties: { runReport: r => { requests.push(r); return {rows:[]}; } } }
});
for (const file of ['generate_dic_html', 'dashboard_analytics']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/' + file + '.js'), 'utf8'), c);
}
const notes = require('../mahler-search-app/data/dic_notes.json').map(([de]) => ({values:{de}}));
const names = c.dashboardHeadwords_(notes);
const dict = '/gaswebapp-manual/mahler-search-app/dic.html';
const ja = dict.replace('dic.html','terms/'), en = ja.replace('/mahler-', '/en/mahler-');
const first = ja + 'schleppen.html', english = en + 'schleppen.html';
function matches(expr, input) {
  if (expr.notExpression) return !matches(expr.notExpression, input);
  if (expr.orGroup) return expr.orGroup.expressions.some(f => matches(f, input));
  if (expr.andGroup) return expr.andGroup.expressions.every(f => matches(f, input));
  const {fieldName, stringFilter, inListFilter} = expr.filter;
  const value = input[fieldName];
  if (inListFilter) return inListFilter.values.includes(value);
  return stringFilter.matchType === 'FULL_REGEXP' ? new RegExp(stringFilter.value).test(value) : value === stringFilter.value;
}
const range = {startDate:'2026-12-15',endDate:'2026-12-21'};
const hostName = 'yutaka-okawachi.github.io';
const sources = dictionaries();
assert.equal(names.size, sources[0].entries.size);
for (const source of sources) {
  for (const entry of source.entries.values()) {
    const slug = entry.file.slice(0,-5);
    const url = '/gaswebapp-manual/' + source.prefix + 'terms/' + entry.file;
    assert.equal(c.dashboardTermSlug_(url), slug);
    assert.equal(c.dashboardSiteLanguage_('',url), source.lang);
    assert.equal(c.normalizeDashboardPagePath(url),dict);
    assert.equal(names.get(slug), entry.row.match(/data-notes-heading="([^"]*)"/)[1]
      .replace(/&quot;/g,'"').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>')
      .replace(/\[\[score:[^\]]*\]\]/gi,'[…]').replace(/\s+/g,' ').trim());
  }
}
for (const lang of ['all','ja','en']) {
  c.runDashboardTermLandings_('properties/mock', range, lang);
  const q = requests.at(-1);
  assert.equal(q.metrics[0].name, 'sessions');
  const row = {hostName, eventName:'dictionary_term_open',sessionDefaultChannelGroup:'Organic Search',landingPage:lang==='en'?english:first};
  const ok = extra => matches(q.dimensionFilter,{...row,...extra});
  assert(ok({}));
  for (const bad of [{hostName:'example.org'},{eventName:'page_view'},{sessionDefaultChannelGroup:'Referral'},
    {sessionDefaultChannelGroup:'Direct'},{sessionDefaultChannelGroup:'Paid Search'},
    ...[dict,ja+'index.html',en+'index.html',ja+'a/b.html',first+'?x=1',ja+'A.html'].map(landingPage=>({landingPage}))]) assert(!ok(bad));
  for (const name of ['PageViews','PageEngagement','MonthlyPageViews','MonthlyPageEngagement']) {
    c['runDashboard'+name+'Report']('properties/mock', range, lang);
    const accepts = pagePath => matches(requests.at(-1).dimensionFilter,{hostName,eventName:'page_view',pagePath});
    assert.equal(accepts(first),lang!=='en');
    assert.equal(accepts(english),lang!=='ja');
    assert(!accepts(ja+'index.html'));
  }
}
const report = items => ({rows: items.map(([values,count]) => ({dimensionValues:values.map(value=>({value})),metricValues:[{value:String(count)}]}))});
const landings = report([
  [[first,first,'google'],5],[[english,english,'bing'],2],[[first,first,'yahoo'],1],
  [[first,ja+'langsam.html','google'],99],[[dict,first,'google'],99],
  [[ja+'abdaempfen.html',ja+'abdaempfen.html','bing'],1],
  [[ja+'old-name.html',ja+'old-name.html','google'],1],[[ja+'index.html',ja+'index.html','bing'],99]
]);
assert.deepEqual(JSON.parse(JSON.stringify(c.buildDashboardTermEntries_(landings,notes))),{
  google:6,bing:3,other:1,unmapped:1,terms:[
    {term:'schleppen',google:5,bing:2,other:1},{term:'abdämpfen',google:0,bing:1,other:0}
  ]
});
assert.equal(c.buildDashboardTermEntries_(null,notes),null);
const all = Array.from(names.keys(),slug => [[ja+slug+'.html',ja+slug+'.html','google'],1]);
const top = c.buildDashboardTermEntries_(report(all),notes);
assert.equal(top.google, names.size);
assert.equal(top.terms.length, Math.min(50,names.size));
assert.equal(top.unmapped,0);
assert.equal(c.dashboardLandingPageLabel(english),'英語版用語集（schleppen）');
const views = report([[['20261215',first],4],[['20261215',english],3],[['20261215',dict],1]]);
const byLang = c.buildDashboardLanguageSummary_(views,{}).rows;
assert.equal(byLang[0].views,5);
assert.equal(byLang[1].views,3);
assert.equal(c.buildDashboardSearchSummary(report([[['20261215','dictionary_term_open','',first],5]])).withResults,0);
c.AnalyticsData.Properties.runReport=()=>{throw new Error('optional report failed');};
assert.equal(c.runDashboardTermLandings_('properties/mock',range,'all'),null);
console.log('Term landing reports: public dictionary mapping, languages, source and exact landing, aliases, aggregation and error handling passed');

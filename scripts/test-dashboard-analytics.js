const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repositoryRoot = path.resolve(__dirname, '..');
const sourcePath = path.join(repositoryRoot, 'src', 'dashboard_analytics.js');
const manifestPath = path.join(repositoryRoot, 'src', 'appsscript.json');
const getRouterPath = path.join(repositoryRoot, 'src', 'mahler_server.js');
const postRouterPath = path.join(repositoryRoot, 'src', 'web_trigger.js');
const dictionaryGeneratorPath = path.join(repositoryRoot, 'src', 'generate_dic_html.js');
const publicAppScriptPath = path.join(repositoryRoot, 'mahler-search-app', 'js', 'app.js');
const analyticsScriptPath = path.join(repositoryRoot, 'mahler-search-app', 'js', 'analytics.js');
const mahlerPagePath = path.join(repositoryRoot, 'mahler-search-app', 'mahler.html');
const workSearchScriptPath = path.join(repositoryRoot, 'mahler-search-app', 'js', 'wagner_strauss.js');
const publicTermSearchPages = [
  'terms_search.html',
  'rs_terms_search.html',
  'rw_terms_search.html'
].map(fileName => path.join(repositoryRoot, 'mahler-search-app', fileName));

let analyticsCallCount = 0;
let notesReadCount = 0;
let lockAcquireCount = 0;
let lockReleaseCount = 0;
const cacheValues = new Map();
const scriptProperties = {
  DASHBOARD_API_TOKEN: 'synthetic-read-only-dashboard-token',
  GA4_PROPERTY_ID: '471296729',
  SPREADSHEET_ID: 'spreadsheet-test-id'
};

function reportRow(dimensions, metric) {
  const metrics = Array.isArray(metric) ? metric : [metric];
  return {
    dimensionValues: dimensions.map(value => ({ value: String(value) })),
    metricValues: metrics.map(value => ({ value: String(value) }))
  };
}

const pageViewsReport = {
  rows: [
    reportRow(['20260726', '/gaswebapp-manual/mahler-search-app/dic.html'], 10),
    reportRow(['20260725', '/gaswebapp-manual/'], 5)
  ]
};

const previousPageViewsReport = {
  rows: [
    reportRow(['20260719', '/gaswebapp-manual/mahler-search-app/dic.html'], 8),
    reportRow(['20260719', '/gaswebapp-manual/'], 4)
  ]
};

const pageEngagementReport = {
  rows: [
    reportRow(
      ['/gaswebapp-manual/mahler-search-app/dic.html'],
      [90, 3]
    ),
    reportRow(['/gaswebapp-manual/'], [45, 2])
  ]
};

const previousPageEngagementReport = {
  rows: [
    reportRow(
      ['/gaswebapp-manual/mahler-search-app/dic.html'],
      [60, 4]
    ),
    reportRow(['/gaswebapp-manual/'], [30, 3])
  ]
};

const activityReport = {
  rows: [
    reportRow([
      '20260726',
      'view_search_results',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'gm_term',
      '(not set)'
    ], 3),
    reportRow([
      '20260726',
      'search_no_results',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'gm_term',
      '(not set)'
    ], 1),
    reportRow([
      '20260726',
      'view_search_results',
      '(not set)',
      '/macros/s/test/exec',
      'gm_term',
      '(not set)'
    ], 2),
    reportRow([
      '20260726',
      'view_example_search_results',
      '/gaswebapp-manual/mahler-search-app/dic.html',
      '/gaswebapp-manual/mahler-search-app/dic.html',
      'gm_term',
      '/gaswebapp-manual/mahler-search-app/terms_search.html'
    ], 2)
  ]
};

const previousActivityReport = {
  rows: [
    reportRow([
      '20260719',
      'view_search_results',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'gm_term',
      '(not set)'
    ], 3),
    reportRow([
      '20260719',
      'search_no_results',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'gm_term',
      '(not set)'
    ], 1),
    reportRow([
      '20260719',
      'view_example_search_results',
      '/gaswebapp-manual/mahler-search-app/dic.html',
      '/gaswebapp-manual/mahler-search-app/dic.html',
      'gm_term',
      '/gaswebapp-manual/mahler-search-app/terms_search.html'
    ], 1)
  ]
};

const searchMovesReport = {
  rows: [
    reportRow([
      '/gaswebapp-manual/',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'search_navigation',
      '/gaswebapp-manual/'
    ], 4),
    reportRow([
      '/gaswebapp-manual/mahler-search-app/dic.html',
      '/gaswebapp-manual/mahler-search-app/rw_terms_search.html',
      'example_search',
      '/gaswebapp-manual/mahler-search-app/dic.html'
    ], 3),
    reportRow([
      '/gaswebapp-manual/mahler-search-app/dic.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'example_search',
      '/gaswebapp-manual/mahler-search-app/dic.html'
    ], 5),
    reportRow([
      '/gaswebapp-manual/mahler-search-app/dic.html',
      '/gaswebapp-manual/mahler-search-app/rs_terms_search.html',
      'example_search',
      '/gaswebapp-manual/mahler-search-app/dic.html'
    ], 2),
    reportRow([
      '/gaswebapp-manual/mahler-search-app/dic.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'search_navigation',
      '/gaswebapp-manual/mahler-search-app/dic.html'
    ], 7)
  ]
};

const exampleTimingReport = {
  rows: [
    reportRow([
      '/gaswebapp-manual/mahler-search-app/rw_terms_search.html'
    ], [1, 1250]),
    reportRow([
      '/gaswebapp-manual/mahler-search-app/terms_search.html'
    ], [2, 1640])
  ]
};

const termsReport = {
  rows: [
    reportRow([
      'innig',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'gm_term'
    ], 3),
    reportRow([
      'Innig',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'gm_term'
    ], 1),
    reportRow([
      'bewegt',
      '/gaswebapp-manual/mahler-search-app/rs_terms_search.html',
      '/gaswebapp-manual/mahler-search-app/rs_terms_search.html',
      'rs_term'
    ], 2),
    reportRow(['(not set)', '(not set)', '(not set)', '(not set)'], 9)
  ]
};

const worksReport = {
  rows: [
    reportRow(['gm_all', 'マーラーの全ての楽曲', 'GM', 'gm_work'], 3),
    reportRow(['gm_1', '交響曲第1番ニ長調（1884-88）', 'GM', 'gm_work'], 2),
    reportRow(['rw_tristan', 'Tristan und Isolde, WWV 90 (1857-59)', 'RW', 'rw_work_scene'], 2),
    reportRow(['rs_salome', 'Salome, Op.54 (1903-05)', 'RS', 'rs_work_page'], 1),
    reportRow(['(not set)', '(not set)', '(not set)', '(not set)'], 9)
  ]
};

const citiesReport = {
  rows: [
    reportRow(['Tokyo', 'Japan'], [12, 35]),
    reportRow(['Osaka', 'Japan'], [8, 20]),
    reportRow(['Vienna', 'Austria'], [3, 9]),
    reportRow(['(not set)', 'Japan'], [2, 5]),
    reportRow(['(not set)', '(not set)'], [1, 2])
  ]
};

const retentionReport = {
  rows: [
    reportRow(['month_2026_03', '0000'], [10, 10]),
    reportRow(['month_2026_03', '0003'], [1, 10]),
    reportRow(['month_2026_04', '0000'], [10, 10]),
    reportRow(['month_2026_04', '0001'], [4, 10]),
    reportRow(['month_2026_04', '0002'], [3, 10]),
    reportRow(['month_2026_04', '0003'], [2, 10]),
    reportRow(['month_2026_05', '0000'], [20, 20]),
    reportRow(['month_2026_05', '0001'], [5, 20]),
    reportRow(['month_2026_05', '0002'], [2, 20]),
    reportRow(['month_2026_06', '0000'], [15, 15]),
    reportRow(['month_2026_06', '0001'], [2, 15])
  ]
};

const monthlyPageViewsReport = {
  rows: [
    reportRow(['202506', '/gaswebapp-manual/'], 7),
    reportRow(['202607', '/gaswebapp-manual/'], 20),
    reportRow(['202607', '/gaswebapp-manual/mahler-search-app/terms_search.html'], 12)
  ]
};

const monthlyPageEngagementReport = {
  rows: [
    reportRow(['202607', '/gaswebapp-manual/'], [240, 8]),
    reportRow(
      ['202607', '/gaswebapp-manual/mahler-search-app/terms_search.html'],
      [150, 5]
    )
  ]
};

const monthlyActivityReport = {
  rows: [
    reportRow([
      '202607',
      'view_search_results',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'gm_term'
    ], 6),
    reportRow([
      '202607',
      'search_no_results',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      '/gaswebapp-manual/mahler-search-app/terms_search.html',
      'gm_term'
    ], 2)
  ]
};

const monthlyAcquisitionReport = {
  rows: [
    reportRow(['202607', 'Referral', 'referral'], 40),
    reportRow(['202607', 'Organic Search', 'organic'], 30),
    reportRow(['202607', 'Direct', '(none)'], 20),
    reportRow(['202607', 'Unassigned', 'qr'], 10),
    reportRow(['202606', 'Organic Social', 'social'], 15)
  ]
};

const acquisitionSourcesReport = {
  rows: [
    reportRow(['example.org / referral', 'Referral', 'referral'], [40, 0.75, 80]),
    reportRow(['google / organic', 'Organic Search', 'organic'], [30, 0.6, 50]),
    reportRow(['(direct) / (none)', 'Direct', '(none)'], [20, 0.5, 20]),
    reportRow(['line / social', 'Organic Social', 'social'], [15, 0.7, 65]),
    reportRow(['concert_program / qr', 'Unassigned', 'qr'], [10, 0.8, 100])
  ]
};

const acquisitionLandingPagesReport = {
  rows: [
    reportRow(['example.org / referral', '/gaswebapp-manual/mahler-search-app/dic.html'], 35),
    reportRow(['example.org / referral', '/gaswebapp-manual/'], 5),
    reportRow(['google / organic', '/gaswebapp-manual/'], 30),
    reportRow(['(direct) / (none)', '/gaswebapp-manual/'], 20),
    reportRow(['line / social', '/gaswebapp-manual/mahler-search-app/dic.html'], 15),
    reportRow(['concert_program / qr', '/gaswebapp-manual/mahler-search-app/dic.html'], 10)
  ]
};

const acquisitionSearchesReport = {
  rows: [
    reportRow(['example.org / referral'], 8),
    reportRow(['google / organic'], 12),
    reportRow(['(direct) / (none)'], 1),
    reportRow(['line / social'], 3),
    reportRow(['concert_program / qr'], 2)
  ]
};

const context = {
  console,
  URL,
  Logger: { log() {} },
  ScriptApp: {
    AuthMode: { FULL: 'FULL' },
    requireScopes(authMode, scopes) {
      assert.strictEqual(authMode, 'FULL');
      assert.deepStrictEqual(
        JSON.parse(JSON.stringify(scopes)),
        ['https://www.googleapis.com/auth/analytics.readonly']
      );
    }
  },
  Utilities: {
    formatDate(date, timeZone, format) {
      assert.strictEqual(timeZone, 'Asia/Tokyo');
      if (format === 'yyyy-MM-dd') return '2026-07-26';
      if (format === 'yyyy年M月d日 HH:mm') return '2026年7月26日 14:05';
      throw new Error(`Unexpected date format: ${format}`);
    }
  },
  PropertiesService: {
    getScriptProperties() {
      return {
        getProperty(name) {
          return scriptProperties[name] || null;
        }
      };
    }
  },
  CacheService: {
    getScriptCache() {
      return {
        get(key) {
          return cacheValues.get(key) || null;
        },
        put(key, value) {
          cacheValues.set(key, value);
        },
        remove(key) {
          cacheValues.delete(key);
        }
      };
    }
  },
  LockService: {
    getScriptLock() {
      return {
        tryLock(waitMilliseconds) {
          assert.strictEqual(waitMilliseconds, 30000);
          lockAcquireCount += 1;
          return true;
        },
        releaseLock() {
          lockReleaseCount += 1;
        }
      };
    }
  },
  SpreadsheetApp: {
    openById(id) {
      assert.strictEqual(id, 'spreadsheet-test-id');
      return {
        getSheetByName(name) {
          assert.strictEqual(name, 'Notes');
          return {
            getName() { return 'Notes'; },
            getLastColumn() { return 3; },
            getDataRange() {
              notesReadCount++;
              const rows = this.getRange(2, 1, 2, 2).getValues();
              return { getValues: () => [['de', 'ja', 'source'], ...rows.map(row => [...row, '[GM]'])] };
            },
            getLastRow() {
              return 3;
            },
            getRange(row, column, rowCount, columnCount) {
              if (row === 1) return { getDisplayValues: () => [['de', 'ja']], getFormulas: () => [['', '']] };
              assert.deepStrictEqual([row, column, rowCount, columnCount], [2, 1, 2, 2]);
              return {
                getValues() {
                  return [
                    ['innig', '<b>心をこめて</b>\n第二候補'],
                    ['bewegt', '動きをもって']
                  ];
                }
              };
            }
          };
        }
      };
    }
  },
  AnalyticsData: {
    Properties: {
      runReport(request, propertyName) {
        analyticsCallCount += 1;
        assert.strictEqual(propertyName, 'properties/471296729');
        if (!request.dimensions) {
          assert.deepStrictEqual(
            JSON.parse(JSON.stringify(request)),
            {
              dateRanges: [{ startDate: 'today', endDate: 'today' }],
              metrics: [{ name: 'eventCount' }],
              limit: '1'
            }
          );
          return {};
        }
        const dimensionNames = request.dimensions.map(item => item.name).join(',');
        if (dimensionNames === 'cohort,cohortNthMonth') {
          assert.strictEqual(request.dateRanges, undefined);
          assert.strictEqual(request.cohortSpec.cohorts.length, 12);
          assert.deepStrictEqual(
            JSON.parse(JSON.stringify(request.cohortSpec.cohorts[0])),
            {
              name: 'month_2025_07',
              dimension: 'firstSessionDate',
              dateRange: {
                startDate: '2025-07-01',
                endDate: '2025-07-31'
              }
            }
          );
          assert.deepStrictEqual(
            JSON.parse(JSON.stringify(request.cohortSpec.cohortsRange)),
            { granularity: 'MONTHLY', startOffset: 0, endOffset: 3 }
          );
          assert.strictEqual(
            dashboardTestFilters(request.dimensionFilter)[0].fieldName,
            'hostName'
          );
          assert.strictEqual(
            dashboardTestFilters(request.dimensionFilter).find(item => item.stringFilter && item.fieldName !== 'hostName')?.stringFilter.value || dashboardTestFilters(request.dimensionFilter)[0].stringFilter.value,
            'yutaka-okawachi.github.io'
          );
          return retentionReport;
        }
        const requestedRange = JSON.parse(JSON.stringify(request.dateRanges[0]));
        const isMonthlyRange =
          requestedRange.startDate === '2025-08-01' &&
          requestedRange.endDate === '2026-07-26';
        if (isMonthlyRange) {
          if (
            dimensionNames ===
            'yearMonth,sessionDefaultChannelGroup,sessionMedium'
          ) {
            return monthlyAcquisitionReport;
          }
          if (
            dimensionNames ===
            'sessionSourceMedium,sessionDefaultChannelGroup,sessionMedium'
          ) {
            return acquisitionSourcesReport;
          }
          if (dimensionNames === 'sessionSourceMedium,landingPage') {
            return acquisitionLandingPagesReport;
          }
          if (dimensionNames === 'sessionSourceMedium') {
            return acquisitionSearchesReport;
          }
          if (dimensionNames === 'yearMonth,pagePath') {
            const metricNames = request.metrics.map(item => item.name).join(',');
            return metricNames === 'eventCount'
              ? monthlyPageViewsReport
              : monthlyPageEngagementReport;
          }
          if (
            dimensionNames ===
            'yearMonth,eventName,customEvent:source_page,pagePath,customEvent:search_type'
          ) {
            return monthlyActivityReport;
          }
          throw new Error(`Unexpected monthly report dimensions: ${dimensionNames}`);
        }
        const isPreviousRange =
          requestedRange.startDate === '2026-07-13' &&
          requestedRange.endDate === '2026-07-19';
        assert.ok(
          isPreviousRange ||
          (
            requestedRange.startDate === '2026-07-20' &&
            requestedRange.endDate === '2026-07-26'
          )
        );
        if (dimensionNames === 'landingPage,pagePath,sessionSource') {
          assert.deepStrictEqual(JSON.parse(JSON.stringify(request.metrics)), [{ name: 'sessions' }]);
          return { rows: [] };
        }
        if (dimensionNames === 'date,pagePath') {
          return isPreviousRange ? previousPageViewsReport : pageViewsReport;
        }
        if (dimensionNames === 'pagePath') {
          assert.deepStrictEqual(
            JSON.parse(JSON.stringify(request.metrics)),
            [
              { name: 'userEngagementDuration' },
              { name: 'activeUsers' }
            ]
          );
          return isPreviousRange
            ? previousPageEngagementReport
            : pageEngagementReport;
        }
        if (
          dimensionNames ===
          'date,eventName,customEvent:source_page,pagePath,customEvent:search_type,customEvent:destination_page'
        ) {
          return isPreviousRange ? previousActivityReport : activityReport;
        }
        if (
          dimensionNames ===
          'customEvent:source_page,customEvent:destination_page,customEvent:link_type,pagePath'
        ) {
          assert.strictEqual(
            dashboardTestFilters(request.dimensionFilter).find(item => item.stringFilter && item.fieldName !== 'hostName')?.stringFilter.value || dashboardTestFilters(request.dimensionFilter)[0].stringFilter.value,
            'search_page_move'
          );
          return searchMovesReport;
        }
        if (dimensionNames === 'customEvent:destination_page') {
          assert.deepStrictEqual(
            JSON.parse(JSON.stringify(request.metrics)),
            [{ name: 'eventCount' }, { name: 'eventValue' }]
          );
          assert.strictEqual(
            dashboardTestFilters(request.dimensionFilter).find(item => item.stringFilter && item.fieldName !== 'hostName')?.stringFilter.value || dashboardTestFilters(request.dimensionFilter)[0].stringFilter.value,
            'dictionary_example_timing'
          );
          return exampleTimingReport;
        }
        if (
          dimensionNames ===
          'searchTerm,customEvent:source_page,pagePath,customEvent:search_type'
        ) {
          const eventFilter = { filter: dashboardTestFilters(request.dimensionFilter).find(item => item.fieldName === 'eventName') };
          assert.strictEqual(
            eventFilter.filter.stringFilter.value,
            'view_search_results'
          );
          return termsReport;
        }
        if (
          dimensionNames ===
          'customEvent:work_id,customEvent:work_title,customEvent:composer,customEvent:search_type,pagePath'
        ) {
          assert.strictEqual(
            dashboardTestFilters(request.dimensionFilter).find(item => item.stringFilter && item.fieldName !== 'hostName')?.stringFilter.value || dashboardTestFilters(request.dimensionFilter)[0].stringFilter.value,
            'work_search_selection'
          );
          return worksReport;
        }
        if (dimensionNames === 'city,country') {
          assert.strictEqual(
            dashboardTestFilters(request.dimensionFilter).find(item => item.stringFilter && item.fieldName !== 'hostName')?.stringFilter.value || dashboardTestFilters(request.dimensionFilter)[0].stringFilter.value,
            'yutaka-okawachi.github.io'
          );
          return citiesReport;
        }
        throw new Error(`Unexpected report dimensions: ${dimensionNames}`);
      }
    }
  },
  createJsonResponse(data) {
    return data;
  }
};

vm.createContext(context);
vm.runInContext(['sheet_column_layout','notes_registration'].map(name => fs.readFileSync(path.join(repositoryRoot, 'src/'+name+'.js'), 'utf8')).join('\n') + '\n' + fs.readFileSync(sourcePath, 'utf8'), context, {
  filename: sourcePath
});

assert.strictEqual(context.parseDashboardPeriod('7'), 7);
assert.strictEqual(context.parseDashboardPeriod(90), 90);
assert.strictEqual(context.parseDashboardPeriod(180), 180);
assert.strictEqual(context.parseDashboardPeriod('180'), 180);
assert.strictEqual(context.parseDashboardPeriod('14'), null);
assert.strictEqual(context.parseDashboardPeriod('7days'), null);
assert.strictEqual(
  context.verifyDashboardAnalyticsAccess(),
  'Analytics Data API access: OK'
);
assert.strictEqual(analyticsCallCount, 1);

const invalid = context.handleDashboardAnalyticsRequest({ period: '14', dashboardToken: scriptProperties.DASHBOARD_API_TOKEN });
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(invalid)),
  {
    error: {
      code: 'INVALID_PERIOD',
      message: 'period must be one of 7, 30, 90, 180'
    }
  }
);
assert.strictEqual(analyticsCallCount, 1);

const readsBeforeResult = notesReadCount;
const result = context.getDashboardAnalytics(7);
assert.strictEqual(notesReadCount - readsBeforeResult, 1, 'One Notes grid supplies both language maps');
assert.strictEqual(analyticsCallCount, 21);
assert.strictEqual(lockAcquireCount, 1);
assert.strictEqual(lockReleaseCount, 1);
assert.strictEqual(result.schemaVersion, 9);
assert.deepStrictEqual(JSON.parse(JSON.stringify(result.dictionaryEntries)), {
  google: 0, bing: 0, other: 0, unmapped: 0, terms: []
});
assert.strictEqual(result.granularity, 'day');
assert.strictEqual(result.period, 7);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.range)),
  { startDate: '2026-07-20', endDate: '2026-07-26' }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.previous.range)),
  { startDate: '2026-07-13', endDate: '2026-07-19' }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.searchSummary)),
  { withResults: 5, noResults: 1, successRate: 83.3 }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.previous.searchSummary)),
  { withResults: 3, noResults: 1, successRate: 75 }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.searchMethods)),
  [
    { key: 'term', label: '用語から検索', count: 6 },
    {
      key: 'mahler_work',
      label: '曲名・楽器等から検索（Mahler）',
      count: 0
    },
    {
      key: 'opera_work',
      label: '曲名・場面等から検索（Wagner / R. Strauss）',
      count: 0
    },
    {
      key: 'unclassified',
      label: '分類情報なし（過去データ等）',
      count: 0
    }
  ]
);
assert.strictEqual(result.retention.granularity, 'month');
assert.strictEqual(result.retention.asOfDate, '2026-07-26');
assert.strictEqual(result.retention.rows.length, 12);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.retention.summary)),
  {
    nextMonth: { returningUsers: 9, eligibleUsers: 40, rate: 22.5 },
    thirdMonth: { returningUsers: 1, eligibleUsers: 10, rate: 10 },
    latestFirstVisitUsers: 15
  }
);
const aprilRetention = result.retention.rows.find(row => row.month === '2026-04');
const juneRetention = result.retention.rows.find(row => row.month === '2026-06');
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(aprilRetention.periods[1])),
  { offset: 1, returningUsers: 4, rate: 40, status: 'complete' }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(aprilRetention.periods[3])),
  { offset: 3, returningUsers: 2, rate: 20, status: 'collecting' }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(juneRetention.periods[1])),
  { offset: 1, returningUsers: 2, rate: 13.3, status: 'collecting' }
);
assert.strictEqual(result.pageTrends.granularity, 'month');
assert.strictEqual(result.pageTrends.asOfDate, '2026-07-26');
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.pageTrends.range)),
  { startMonth: '2025-08', endMonth: '2026-07' }
);
assert.strictEqual(result.pageTrends.pages.length, 13);
const homeTrend = result.pageTrends.pages.find(page => page.page === 'HOME');
const gmTermsTrend = result.pageTrends.pages.find(
  page => page.page === '用語から検索 (GM)'
);
const dictionaryTrend = result.pageTrends.pages.find(
  page => page.page === 'ドイツ語の音楽用語集'
);
assert.strictEqual(homeTrend.months.length, 12);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(homeTrend.months[11])),
  {
    month: '2026-07',
    views: 20,
    averageEngagementSeconds: 30,
    searches: null,
    status: 'collecting'
  }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(gmTermsTrend.months[11])),
  {
    month: '2026-07',
    views: 12,
    averageEngagementSeconds: 30,
    searches: 8,
    status: 'collecting'
  }
);
assert.strictEqual(dictionaryTrend.months[11].searches, null);
assert.strictEqual(result.acquisition.granularity, 'month');
assert.strictEqual(result.acquisition.totalSessions, 115);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.acquisition.summary)),
  [
    { key: 'referral', label: '紹介・共有', sessions: 65, share: 56.5 },
    { key: 'search', label: '検索', sessions: 30, share: 26.1 },
    { key: 'direct', label: '直接', sessions: 20, share: 17.4 },
    { key: 'other', label: 'その他', sessions: 0, share: 0 }
  ]
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.acquisition.months[11])),
  {
    month: '2026-07',
    totalSessions: 100,
    status: 'collecting',
    channels: [
      { key: 'referral', label: '紹介・共有', sessions: 50, share: 50 },
      { key: 'search', label: '検索', sessions: 30, share: 30 },
      { key: 'direct', label: '直接', sessions: 20, share: 20 },
      { key: 'other', label: 'その他', sessions: 0, share: 0 }
    ]
  }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.acquisition.sources[0])),
  {
    sourceMedium: 'example.org / referral',
    channel: '紹介・共有',
    sessions: 40,
    share: 34.8,
    engagementRate: 75,
    averageEngagementSeconds: 80,
    searches: 8,
    searchesPerSession: 0.2,
    landingPage: 'ドイツ語の音楽用語集'
  }
);
assert.strictEqual(result.daily.length, 7);
assert.strictEqual(result.previous.daily.length, 7);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.daily[result.daily.length - 1])),
  { date: '7/26', searches: 6, views: 10, exampleClicks: 2 }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.previous.daily[result.previous.daily.length - 1])),
  { date: '7/19', searches: 4, views: 12, exampleClicks: 1 }
);
assert.strictEqual(
  result.daily.reduce((sum, day) => sum + day.views, 0),
  15
);

const home = result.pages.find(page => page.page === 'HOME');
const dictionary = result.pages.find(page => page.page === 'ドイツ語の音楽用語集');
const gmTerms = result.pages.find(page => page.page === '用語から検索 (GM)');
assert.strictEqual(result.pages.length, 13);
assert.strictEqual(result.pages[0].page, 'HOME');
assert.strictEqual(result.pages[1].page, 'ドイツ語の音楽用語集');
assert.strictEqual(result.pages[10].page, 'その他');
assert.strictEqual(
  result.pages.some(page => page.path.endsWith('/notes.html')),
  false
);
assert.strictEqual(home.views, 5);
assert.strictEqual(home.averageEngagementSeconds, 22.5);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(home.previous)),
  { views: 4, averageEngagementSeconds: 10, searches: 0 }
);
assert.strictEqual(home.searchMoves, 4);
assert.strictEqual(dictionary.views, 10);
assert.strictEqual(dictionary.averageEngagementSeconds, 30);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(dictionary.previous)),
  { views: 8, averageEngagementSeconds: 15, searches: 0 }
);
assert.strictEqual(dictionary.searchMoves, 17);
assert.strictEqual(dictionary.exampleClicks, 2);
assert.strictEqual(gmTerms.searches, 6);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(gmTerms.previous)),
  { views: 0, averageEngagementSeconds: 0, searches: 4 }
);
assert.deepStrictEqual(Array.from(gmTerms.topTerms), ['innig']);

assert.strictEqual(result.terms.length, 2);
assert.strictEqual(result.terms[0].term, 'innig');
assert.strictEqual(result.terms[0].translation, '心をこめて');
assert.strictEqual(result.terms[0].searches, 4);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.terms[0].pages)),
  [{ name: '用語から検索 (GM)', count: 4 }]
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.dictionaryExampleMoves)),
  [
    {
      composer: 'Wagner',
      path: '/gaswebapp-manual/mahler-search-app/rw_terms_search.html',
      count: 0
    },
    {
      composer: 'Mahler',
      path: '/gaswebapp-manual/mahler-search-app/terms_search.html',
      count: 2
    },
    {
      composer: 'R. Strauss',
      path: '/gaswebapp-manual/mahler-search-app/rs_terms_search.html',
      count: 0
    }
  ]
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.dictionaryExamplePerformance)),
  {
    sampleCount: 3,
    averageMilliseconds: 963,
    composers: [
      {
        composer: 'Wagner',
        path: '/gaswebapp-manual/mahler-search-app/rw_terms_search.html',
        sampleCount: 1,
        averageMilliseconds: 1250
      },
      {
        composer: 'Mahler',
        path: '/gaswebapp-manual/mahler-search-app/terms_search.html',
        sampleCount: 2,
        averageMilliseconds: 820
      },
      {
        composer: 'R. Strauss',
        path: '/gaswebapp-manual/mahler-search-app/rs_terms_search.html',
        sampleCount: 0,
        averageMilliseconds: null
      }
    ]
  }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.works)),
  [
    {
      workId: 'gm_all',
      workTitle: 'マーラーの全ての楽曲',
      composer: 'Mahler',
      searches: 3,
      languageCounts: { ja: 0, en: 0, unknown: 3 }
    },
    {
      workId: 'gm_1',
      workTitle: '交響曲第1番ニ長調（1884-88）',
      composer: 'Mahler',
      searches: 2,
      languageCounts: { ja: 0, en: 0, unknown: 2 }
    },
    {
      workId: 'rw_tristan',
      workTitle: 'Tristan und Isolde, WWV 90 (1857-59)',
      composer: 'Wagner',
      searches: 2,
      languageCounts: { ja: 0, en: 0, unknown: 2 }
    },
    {
      workId: 'rs_salome',
      workTitle: 'Salome, Op.54 (1903-05)',
      composer: 'R. Strauss',
      searches: 1,
      languageCounts: { ja: 0, en: 0, unknown: 1 }
    }
  ]
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(result.cities)),
  [
    {
      city: 'Tokyo',
      country: 'Japan',
      displayName: 'Tokyo (Japan)',
      users: 12,
      sessions: 35
    },
    {
      city: 'Osaka',
      country: 'Japan',
      displayName: 'Osaka (Japan)',
      users: 8,
      sessions: 20
    },
    {
      city: 'Vienna',
      country: 'Austria',
      displayName: 'Vienna (Austria)',
      users: 3,
      sessions: 9
    },
    {
      city: '特定不能/その他',
      country: 'Japan',
      displayName: '特定不能/その他 (Japan)',
      users: 2,
      sessions: 5
    },
    {
      city: '特定不能/その他',
      country: '(not set)',
      displayName: '特定不能/その他',
      users: 1,
      sessions: 2
    }
  ]
);

const manyTermsReport = {
  rows: Array.from({ length: 55 }, (_, index) => reportRow([
    `term-${String(index + 1).padStart(2, '0')}`,
    '/gaswebapp-manual/mahler-search-app/terms_search.html',
    '/gaswebapp-manual/mahler-search-app/terms_search.html',
    'gm_term'
  ], index + 1))
};
const limitedTermsResult = context.buildDashboardAnalyticsResponse(
  7,
  context.createDashboardDateRange(7),
  {
    pageViews: {},
    activity: {},
    searchMoves: {},
    terms: manyTermsReport,
    previousRange: { startDate: '2026-07-13', endDate: '2026-07-19' },
    previousPageViews: {},
    previousActivity: {}
  }
);
assert.strictEqual(limitedTermsResult.terms.length, 50);
assert.strictEqual(limitedTermsResult.terms[0].term, 'term-55');
assert.strictEqual(limitedTermsResult.terms[0].searches, 55);
assert.strictEqual(limitedTermsResult.terms[49].term, 'term-06');
assert.strictEqual(limitedTermsResult.terms[49].searches, 6);

const manyWorksReport = {
  rows: Array.from({ length: 55 }, (_, index) => reportRow([
    `gm_${String(index + 1).padStart(2, '0')}`,
    `作品${String(index + 1).padStart(2, '0')}`,
    'GM',
    'gm_work'
  ], index + 1))
};
const limitedWorksResult = context.buildDashboardAnalyticsResponse(
  7,
  context.createDashboardDateRange(7),
  {
    pageViews: {},
    activity: {},
    searchMoves: {},
    terms: {},
    works: manyWorksReport,
    previousRange: { startDate: '2026-07-13', endDate: '2026-07-19' },
    previousPageViews: {},
    previousActivity: {}
  }
);
assert.strictEqual(limitedWorksResult.works.length, 50);
assert.strictEqual(limitedWorksResult.works[0].workTitle, '作品55');
assert.strictEqual(limitedWorksResult.works[0].searches, 55);
assert.strictEqual(limitedWorksResult.works[49].workTitle, '作品06');
assert.strictEqual(limitedWorksResult.works[49].searches, 6);

const searchMethodResult = context.buildDashboardAnalyticsResponse(
  7,
  context.createDashboardDateRange(7),
  {
    pageViews: {},
    activity: {
      rows: [
        reportRow([
          '20260726',
          'view_search_results',
          '/gaswebapp-manual/mahler-search-app/mahler.html',
          '/gaswebapp-manual/mahler-search-app/mahler.html',
          'gm_work',
          '(not set)'
        ], 4),
        reportRow([
          '20260726',
          'search_no_results',
          '/gaswebapp-manual/mahler-search-app/richard_wagner.html',
          '/gaswebapp-manual/mahler-search-app/richard_wagner.html',
          'rw_work_scene',
          '(not set)'
        ], 2)
      ]
    },
    searchMoves: {},
    terms: {},
    previousRange: { startDate: '2026-07-13', endDate: '2026-07-19' },
    previousPageViews: {},
    previousActivity: {}
  }
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(searchMethodResult.searchMethods)),
  [
    { key: 'term', label: '用語から検索', count: 0 },
    {
      key: 'mahler_work',
      label: '曲名・楽器等から検索（Mahler）',
      count: 4
    },
    {
      key: 'opera_work',
      label: '曲名・場面等から検索（Wagner / R. Strauss）',
      count: 2
    },
    {
      key: 'unclassified',
      label: '分類情報なし（過去データ等）',
      count: 0
    }
  ]
);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(searchMethodResult.searchSummary)),
  { withResults: 4, noResults: 2, successRate: 66.7 }
);
assert.strictEqual(
  context.chooseDashboardSearchMethodKey(
    '/gaswebapp-manual/mahler-search-app/rs_terms_search.html',
    '(not set)'
  ),
  'term'
);
assert.strictEqual(
  context.chooseDashboardSearchMethodKey(
    '/gaswebapp-manual/mahler-search-app/mahler.html',
    '(not set)'
  ),
  'mahler_work'
);
assert.strictEqual(
  context.chooseDashboardSearchMethodKey(
    '/gaswebapp-manual/mahler-search-app/richard_wagner.html',
    '(not set)'
  ),
  'opera_work'
);

const readsBeforeCache = notesReadCount;
const cachedResult = context.getDashboardAnalytics(7);
assert.strictEqual(notesReadCount, readsBeforeCache, 'Cached dashboard does not reread Notes');
assert.strictEqual(analyticsCallCount, 21);
assert.strictEqual(lockAcquireCount, 1);
assert.strictEqual(lockReleaseCount, 1);
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(cachedResult)),
  JSON.parse(JSON.stringify(result))
);

[
  { period: 7, startDate: '2026-07-20' },
  { period: 30, startDate: '2026-06-27' },
  { period: 90, startDate: '2026-04-28' },
  { period: 180, startDate: '2026-01-28' }
].forEach(testCase => {
  const range = context.createDashboardDateRange(testCase.period);
  const previousRange = context.createDashboardPreviousDateRange(
    range,
    testCase.period
  );
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(range)),
    { startDate: testCase.startDate, endDate: '2026-07-26' }
  );
  assert.strictEqual(previousRange.endDate, context.shiftDashboardIsoDate(range.startDate, -1));
  const emptyResponse = context.buildDashboardAnalyticsResponse(
    testCase.period,
    range,
    {
      pageViews: {},
      pageEngagement: {},
      activity: {},
      searchMoves: {},
      terms: {},
      previousRange: previousRange,
      previousPageViews: {},
      previousActivity: {}
    }
  );
  const expectedDailyLength = testCase.period === 180 ? 26 : testCase.period;
  assert.strictEqual(emptyResponse.granularity, testCase.period === 180 ? 'week' : 'day');
  assert.strictEqual(emptyResponse.daily.length, expectedDailyLength);
  assert.strictEqual(emptyResponse.daily[0].searches, 0);
  assert.strictEqual(emptyResponse.daily[0].views, 0);
  assert.strictEqual(emptyResponse.daily[0].exampleClicks, 0);
  assert.strictEqual(emptyResponse.previous.daily.length, expectedDailyLength);
  assert.strictEqual(emptyResponse.previous.daily[0].searches, 0);
  assert.strictEqual(emptyResponse.previous.daily[0].views, 0);
  assert.strictEqual(emptyResponse.previous.daily[0].exampleClicks, 0);
  assert.strictEqual(emptyResponse.pages.length, 13);
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(emptyResponse.dictionaryExamplePerformance)),
    {
      sampleCount: 0,
      averageMilliseconds: null,
      composers: [
        {
          composer: 'Wagner',
          path: '/gaswebapp-manual/mahler-search-app/rw_terms_search.html',
          sampleCount: 0,
          averageMilliseconds: null
        },
        {
          composer: 'Mahler',
          path: '/gaswebapp-manual/mahler-search-app/terms_search.html',
          sampleCount: 0,
          averageMilliseconds: null
        },
        {
          composer: 'R. Strauss',
          path: '/gaswebapp-manual/mahler-search-app/rs_terms_search.html',
          sampleCount: 0,
          averageMilliseconds: null
        }
      ]
    }
  );
});

function assertFiniteNonNegativeCounts(value, key) {
  if (Array.isArray(value)) {
    value.forEach(item => assertFiniteNonNegativeCounts(item, key));
    return;
  }
  if (!value || typeof value !== 'object') return;
  Object.keys(value).forEach(childKey => {
    const childValue = value[childKey];
    if (
      ['searches', 'views', 'exampleClicks', 'searchMoves', 'count', 'users', 'sessions'].includes(childKey)
    ) {
      if (childValue === null && childKey === 'searches') return;
      assert.strictEqual(Number.isFinite(childValue), true);
      assert.strictEqual(Number.isInteger(childValue), true);
      assert.ok(childValue >= 0);
    } else if (childKey === 'averageEngagementSeconds') {
      if (childValue === null) return;
      assert.strictEqual(Number.isFinite(childValue), true);
      assert.ok(childValue >= 0);
    } else {
      assertFiniteNonNegativeCounts(childValue, childKey);
    }
  });
}

assertFiniteNonNegativeCounts(result);

cacheValues.clear();
scriptProperties.GA4_PROPERTY_ID = '';
const missingConfiguration = context.handleDashboardAnalyticsRequest({ period: '7', dashboardToken: scriptProperties.DASHBOARD_API_TOKEN });
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(missingConfiguration)),
  {
    error: {
      code: 'CONFIGURATION_ERROR',
      message: 'Dashboard analytics is not configured'
    }
  }
);
assert.strictEqual(JSON.stringify(missingConfiguration).includes('spreadsheet-test-id'), false);

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/analytics.readonly'));
assert.deepStrictEqual(manifest.dependencies.enabledAdvancedServices, [{
  userSymbol: 'AnalyticsData',
  version: 'v1beta',
  serviceId: 'analyticsdata'
}]);

const getRouterSource = fs.readFileSync(getRouterPath, 'utf8');
const postRouterSource = fs.readFileSync(postRouterPath, 'utf8');
const dictionaryGeneratorSource = fs.readFileSync(dictionaryGeneratorPath, 'utf8');
const publicAppScriptSource = fs.readFileSync(publicAppScriptPath, 'utf8');
const analyticsScriptSource = fs.readFileSync(analyticsScriptPath, 'utf8');
const mahlerPageSource = fs.readFileSync(mahlerPagePath, 'utf8');
const workSearchScriptSource = fs.readFileSync(workSearchScriptPath, 'utf8');
assert.ok(getRouterSource.includes("parameters.api === 'dashboard'"));
assert.ok(postRouterSource.includes("data.api === 'dashboard'"));
assert.ok(dictionaryGeneratorSource.includes('&source=dictionary_example'));
assert.strictEqual(dictionaryGeneratorSource.includes("'click_view_example'"), false);
assert.ok(publicAppScriptSource.includes("resultCount > 0"));
assert.ok(publicAppScriptSource.includes("urlParams.get('source') === 'dictionary_example'"));
assert.ok(publicAppScriptSource.includes("'view_example_search_results'"));
assert.ok(publicAppScriptSource.includes("'dictionary_example_timing'"));
assert.ok(publicAppScriptSource.includes('duration_ms: elapsedMilliseconds'));
assert.ok(publicAppScriptSource.includes("'work_search_selection'"));
assert.ok(publicAppScriptSource.includes('work_id: workId'));
assert.ok(publicAppScriptSource.includes("normalize('NFKC')"));
assert.ok(publicAppScriptSource.includes('getDictionaryExampleNavigationStart'));
assert.ok(mahlerPageSource.includes("workId: 'gm_all'"));
assert.ok(mahlerPageSource.includes("workTitle: 'マーラーの全ての楽曲'"));
assert.ok(mahlerPageSource.includes('workSelections: getMahlerWorkAnalyticsSelections(works)'));
assert.ok(workSearchScriptSource.includes('function getOperaWorkAnalyticsSelection'));
assert.strictEqual(
  (workSearchScriptSource.match(/workSelections: getOperaWorkAnalyticsSelection/g) || []).length,
  5
);

function evaluateWorkSelectionTracking(source) {
  const helperStart = source.indexOf('function trackSearchResults');
  const endMarker = 'window.trackSearchResults = trackSearchResults;';
  const helperEnd = source.indexOf(endMarker, helperStart) + endMarker.length;
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const calls = [];
  const trackingContext = {
    Array,
    Object,
    Set,
    String,
    URLSearchParams,
    getSearchResultCount: () => 4,
    window: {
      location: {
        pathname: '/gaswebapp-manual/mahler-search-app/mahler.html',
        search: ''
      },
      getAnalyticsPagePath: () => '/gaswebapp-manual/mahler-search-app/mahler.html',
      gtag: (...args) => calls.push(args)
    }
  };
  vm.createContext(trackingContext);
  const guardStart = source.indexOf('function getSiteLanguage');
  const guardEnd = source.indexOf('function normalizeDictionaryExampleTimingTerm', guardStart);
  assert.ok(guardStart >= 0 && guardEnd > guardStart);
  vm.runInContext(source.slice(guardStart, guardEnd), trackingContext);
  vm.runInContext(source.slice(helperStart, helperEnd), trackingContext);
  trackingContext.trackSearchResults({
    searchTerm: 'works:test',
    searchType: 'gm_work',
    resultCount: 4,
    workSelections: [
      { composer: 'GM', workId: 'gm_1', workTitle: '交響曲第1番' },
      { composer: 'GM', workId: 'gm_2', workTitle: '交響曲第2番' },
      { composer: 'GM', workId: 'gm_1', workTitle: '交響曲第1番' }
    ],
    params: { composer: 'GM' }
  });
  return calls;
}

const workSelectionCalls = evaluateWorkSelectionTracking(publicAppScriptSource);
assert.strictEqual(workSelectionCalls.length, 3);
assert.strictEqual(workSelectionCalls[0][1], 'view_search_results');
assert.strictEqual(workSelectionCalls[1][1], 'work_search_selection');
assert.strictEqual(workSelectionCalls[1][2].work_id, 'gm_1');
assert.strictEqual(workSelectionCalls[2][2].work_id, 'gm_2');

function evaluateZeroResultWorkSelectionTracking(source) {
  const helperStart = source.indexOf('function trackSearchResults');
  const endMarker = 'window.trackSearchResults = trackSearchResults;';
  const helperEnd = source.indexOf(endMarker, helperStart) + endMarker.length;
  const calls = [];
  const trackingContext = {
    Array,
    Object,
    Set,
    String,
    URLSearchParams,
    getSearchResultCount: () => 0,
    window: {
      location: {
        pathname: '/gaswebapp-manual/mahler-search-app/mahler.html',
        search: ''
      },
      getAnalyticsPagePath: () => '/gaswebapp-manual/mahler-search-app/mahler.html',
      gtag: (...args) => calls.push(args)
    }
  };
  vm.createContext(trackingContext);
  const guardStart = source.indexOf('function getSiteLanguage');
  const guardEnd = source.indexOf('function normalizeDictionaryExampleTimingTerm', guardStart);
  assert.ok(guardStart >= 0 && guardEnd > guardStart);
  vm.runInContext(source.slice(guardStart, guardEnd), trackingContext);
  vm.runInContext(source.slice(helperStart, helperEnd), trackingContext);
  trackingContext.trackSearchResults({
    searchTerm: 'works:ALL',
    searchType: 'gm_work',
    resultCount: 0,
    workSelections: [
      { composer: 'GM', workId: 'gm_all', workTitle: 'マーラーの全ての楽曲' }
    ],
    params: { composer: 'GM' }
  });
  return calls;
}

const zeroResultWorkSelectionCalls = evaluateZeroResultWorkSelectionTracking(
  publicAppScriptSource
);
assert.strictEqual(zeroResultWorkSelectionCalls.length, 2);
assert.strictEqual(zeroResultWorkSelectionCalls[0][1], 'search_no_results');
assert.strictEqual(zeroResultWorkSelectionCalls[1][1], 'work_search_selection');
assert.strictEqual(zeroResultWorkSelectionCalls[1][2].work_id, 'gm_all');

function evaluateDictionaryExampleTiming(source, storedValue, now, timeOrigin) {
  const helperStart = source.indexOf('function normalizeDictionaryExampleTimingTerm');
  const helperEnd = source.indexOf('function trackSearchResults', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const removedKeys = [];
  const timingContext = {
    DICTIONARY_EXAMPLE_TIMING_KEY: 'gmt_dictionary_example_timing',
    DICTIONARY_EXAMPLE_TIMING_MAX_AGE_MS: 5 * 60 * 1000,
    Date: { now: () => now },
    Number,
    String,
    JSON,
    normalizeString: value => String(value)
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss'),
    window: {
      performance: { timeOrigin },
      sessionStorage: {
        getItem: () => storedValue === null ? null : JSON.stringify(storedValue),
        removeItem: key => removedKeys.push(key)
      }
    }
  };
  vm.createContext(timingContext);
  vm.runInContext(source.slice(helperStart, helperEnd), timingContext);
  return {
    milliseconds: timingContext.consumeDictionaryExampleTiming(
      'maessig',
      '/gaswebapp-manual/mahler-search-app/terms_search.html'
    ),
    removedKeys
  };
}

[publicAppScriptSource].forEach(source => {
  const storedTiming = evaluateDictionaryExampleTiming(source, {
    startedAt: 1000,
    searchTerm: 'mäßig',
    destinationPage: '/gaswebapp-manual/mahler-search-app/terms_search.html'
  }, 2500, 500);
  assert.strictEqual(storedTiming.milliseconds, 1500);
  assert.deepStrictEqual(storedTiming.removedKeys, ['gmt_dictionary_example_timing']);

  const fallbackTiming = evaluateDictionaryExampleTiming(source, null, 2500, 400);
  assert.strictEqual(fallbackTiming.milliseconds, 2100);
});

assert.ok(analyticsScriptSource.includes("linkType === 'example_search'"));
assert.ok(analyticsScriptSource.includes('window.sessionStorage.setItem'));
assert.ok(analyticsScriptSource.includes('startedAt: Date.now()'));
publicTermSearchPages.forEach(pagePath => {
  assert.match(fs.readFileSync(pagePath, 'utf8'), /js\/app\.js\?v=[a-f0-9]{12}/);
});
assert.strictEqual(
  fs.readFileSync(sourcePath, 'utf8').includes("'click_view_example'"),
  false
);

console.log('dashboard analytics tests: OK');

function dashboardTestFilters(expression) { if (expression.filter) return [expression.filter]; return (expression.andGroup?.expressions || []).flatMap(dashboardTestFilters); }

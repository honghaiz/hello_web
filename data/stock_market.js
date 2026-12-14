/*
 * Data for stock_market.html — Daily U.S. Stock Market Summary (5-day rolling history).
 *
 * EDIT THIS FILE (or run scripts/update_stocks.mjs), not the HTML.
 * See UPDATE_GUIDE.md for the weekday 6:00 AM PT launchd job and retention rules,
 * and record updates in CHANGELOG.md.
 *
 * Structure:
 *   lastUpdated   YYYY-MM-DD of the most recent report
 *   maxReports    Number of daily reports retained (default: 5)
 *   reports       Array of daily report objects, newest first:
 *     {
 *       date, asOfSession, generatedAt,
 *       snapshot: [{ name, value, change, direction ("up"|"down"|"flat"), takeaway }],
 *       topNews: [{ headline, summary, marketImpact, date, sources }],
 *       weekAhead: [{ event, dateAndTime, expectation, impact, sources }],
 *       sentiment: { rating, confidence, horizon, drivers, invalidationRisk },
 *       bullishStocks: [{ ticker, company, sector, price, move, thesis, keyRisk, sources }],
 *       bearishStocks: [{ ticker, company, sector, price, move, thesis, keyRisk, sources }],
 *       disclaimer
 *     }
 */
window.STOCK_MARKET_DATA = {
  lastUpdated: '2026-12-13',
  maxReports: 5,

  reports: [
    {
      date: '2026-12-13',
      asOfSession: 'Friday, Dec 11, 2026',
      generatedAt: '2026-12-13T19:15:00-08:00',
      snapshot: [
        {
          name: 'S&P 500',
          value: '7,066.17',
          change: '+0.28%',
          direction: 'up',
          takeaway: "Modest rebound after Thursday's -2.91% post-Fed/CPI sell-off.",
        },
        {
          name: 'Nasdaq Composite',
          value: '23,587.96',
          change: '+1.09%',
          direction: 'up',
          takeaway: "Led gains on Broadcom's earnings rally and a chip bounce.",
        },
        {
          name: 'Dow Jones',
          value: '48,993.88',
          change: '-0.31%',
          direction: 'down',
          takeaway: "Lagged following Thursday's 1,580+ point slide (-3.13%).",
        },
        {
          name: 'Russell 2000',
          value: '2,646.16',
          change: '-0.26%',
          direction: 'down',
          takeaway: 'Small caps stayed pressured by higher-for-longer borrowing costs.',
        },
        {
          name: '10-Year Treasury',
          value: '~4.88%',
          change: '-4 to -5 bps',
          direction: 'down',
          takeaway: 'Eased slightly Friday but remains elevated near cycle highs after the Fed hike.',
        },
        {
          name: 'CBOE VIX',
          value: '23.25–23.94',
          change: '-8% to -11%',
          direction: 'down',
          takeaway: "Cooled from Thursday's spike, yet remains above 20, signaling choppy conditions.",
        },
      ],
      topNews: [
        {
          headline: 'Hawkish Federal Reserve Rate Hike & Sticky 3.7% CPI Dent Year-End Rally Hopes',
          summary:
            'The Federal Reserve delivered a unanimous 25 bps rate hike lifting the target range to 4.00%–4.25%, while its updated dot plot pointed to at least 50 bps more in 2027 (median year-end forecast 4.6%). Paired with November CPI at 3.7% YoY, the hawkish shift sparked a steep Thursday sell-off before Friday stabilization.',
          marketImpact:
            'Higher-for-longer rates compress equity multiples, weigh on debt-heavy and small-cap companies, and put a traditional Santa Claus rally at risk.',
          date: '2026-12-12',
          sources: ['schwab.com', 'forex.com', 'federalreserve.gov', 'moneywise.com'],
        },
        {
          headline: 'AI Infrastructure Financing Jitters Split Tech Winners from Losers',
          summary:
            'Concerns over leveraged AI data-center builds grew after Nscale paused construction on an Nvidia-backed West Virginia site over financing hurdles, keeping Nvidia and server names under scrutiny. Conversely, Broadcom (AVGO) rallied +8.72% Friday after posting $35.4B fiscal Q4 revenue and strong custom-AI-chip guidance.',
          marketImpact:
            'Investors are rotating away from debt-reliant or policy-exposed hardware and rewarding cash-generative custom silicon leaders.',
          date: '2026-12-12',
          sources: ['cnn.com', 'fool.com', 'oninvest.com'],
        },
        {
          headline: 'Crude Oil Slides Below $85/bbl on 2027 Oversupply & Growth Concerns',
          summary:
            'Brent crude dropped below $85 per barrel in a sharp weekly slide driven by global demand concerns, 2027 oversupply projections, and easing Middle East risk premiums. Energy stocks lagged while airlines and consumer-transport names saw input-cost relief.',
          marketImpact:
            'Cheaper energy could help cool headline inflation over coming months, partially offsetting hawkish Fed pressure on consumer spending.',
          date: '2026-12-12',
          sources: ['youtube.com'],
        },
      ],
      weekAhead: [
        {
          event: 'November PPI & Advance Retail Sales',
          dateAndTime: 'Tue, Dec 15 (PPI) & Wed, Dec 16 (Retail Sales)',
          expectation: 'Headline PPI expected -0.2% to -0.3% m/m; Retail Sales forecast around +0.6% m/m.',
          impact:
            'Cooler PPI would calm inflation fears from last week’s 3.7% CPI; overly hot Retail Sales could push 10-year yields closer to 5%.',
          sources: ['fedratecalc.com', 'unusualwhales.com', 'talkmarkets.com', 'newyorkfed.org'],
        },
        {
          event: 'Heavyweight Earnings: ORCL, MU, ACN & NKE',
          dateAndTime: 'ORCL Mon Dec 14 (after close); MU, ACN & NKE Thu Dec 17',
          expectation: 'Focus on Oracle AI capex & debt execution, Micron HBM demand, Accenture IT budgets, and Nike turnaround progress.',
          impact:
            'Oracle and Micron will act as the week’s primary referendum on whether AI infrastructure demand is accelerating or hitting a financing wall.',
          sources: ['stocktitan.net', 'tipranks.com', 'tickeron.com', 'yelza.com'],
        },
        {
          event: 'ECB & Bank of England Rate Decisions + Triple-Witching Expiration',
          dateAndTime: 'Thu, Dec 17 (ECB & BoE) & Fri, Dec 18 (Triple-Witching)',
          expectation: 'Markets watch whether European central banks echo the Fed’s hawkish path amid softer regional growth.',
          impact:
            'Policy divergence can move the U.S. dollar and global yields sharply, while Friday’s triple-witching amplifies volume and intraday swings.',
          sources: ['yelza.com', 'litefinance.org', 'senntric.com'],
        },
      ],
      sentiment: {
        rating: 'Cautiously Bearish',
        confidence: 'Medium',
        horizon: 'Next 7 days',
        drivers: [
          'Newly hiked 4.00%–4.25% fed funds rate, hawkish 2027 dot plot (4.6%), and ~4.88% 10-year yield.',
          'VIX remains elevated above 23 heading into December triple-witching options expiration Friday.',
          'Narrow market breadth: Nasdaq +1.09% Friday contrasted with red closes in Dow (-0.31%) and Russell 2000 (-0.26%).',
          'Asymmetric AI capex headline risk ahead of Oracle (Monday) and Micron (Thursday) earnings.',
        ],
        invalidationRisk:
          'A cooler-than-expected PPI print paired with upbeat AI guidance from both Oracle and Micron could pull yields lower and spark a sharp year-end relief rally.',
      },
      bullishStocks: [
        {
          ticker: 'AVGO',
          company: 'Broadcom Inc.',
          sector: 'Technology / Semiconductors',
          price: '$350.80',
          move: '+8.72%',
          thesis:
            'Fiscal Q4 revenue surged to $35.4B with strong custom AI accelerator guidance backed by Google demand, cementing leadership while rivals face financing doubts. Post-earnings institutional follow-through favors cash-generative custom silicon.',
          keyRisk:
            'Profit-taking after a nearly 9% single-day jump or sympathy pullbacks if Oracle or Micron disappoint on AI spending.',
          sources: ['fool.com', 'stocktitan.net'],
        },
        {
          ticker: 'MU',
          company: 'Micron Technology, Inc.',
          sector: 'Technology / Memory Chips',
          price: '$756.75',
          move: '+6.62%',
          thesis:
            'Reports fiscal Q1 results on Thursday, Dec 17, with structural high-bandwidth memory (HBM) demand and pricing power for AI servers remaining a top institutional bull theme. Friday’s +6.62% rally signals buyers stepping back in ahead of the print.',
          keyRisk:
            'Any hint of HBM supply catching up, margin compression, or cautious 2027 capex commentary could trigger a sharp post-earnings reversal.',
          sources: ['fool.com', 'wallstreetzen.com', 'tipranks.com', 'tickeron.com'],
        },
        {
          ticker: 'ACN',
          company: 'Accenture plc',
          sector: 'Technology / IT Consulting',
          price: '$238.93',
          move: '-0.47%',
          thesis:
            'Reports Thursday, Dec 17 and stands out as a lower-leverage enterprise AI implementation play as strategists rotate toward defensive quality. Solid bookings or steady FY27 guidance could attract capital in a choppy tape.',
          keyRisk:
            'Tighter corporate IT consulting budgets under higher interest rates could weigh on bookings growth or forward guidance.',
          sources: ['stockanalysis.com', 'stocktitan.net', 'tickeron.com', 'tipranks.com'],
        },
      ],
      bearishStocks: [
        {
          ticker: 'ORCL',
          company: 'Oracle Corporation',
          sector: 'Technology / Cloud Software',
          price: '$97.18',
          move: '+0.43%',
          thesis:
            'Reports Monday evening (Dec 14) amid acute Wall Street scrutiny over debt-funded AI data-center capex and higher borrowing costs. Quantitative and analyst models flag elevated print risk if capital outlays outpace near-term cloud cash conversion.',
          keyRisk:
            'A clean beat on OCI cloud growth and backlog with disciplined capex guidance could trigger a sharp relief rally.',
          sources: ['seekingalpha.com', 'tickeron.com', 'stocktitan.net', 'cnn.com'],
        },
        {
          ticker: 'NKE',
          company: 'NIKE, Inc.',
          sector: 'Consumer Discretionary / Apparel',
          price: '$34.16',
          move: '+0.21%',
          thesis:
            'Reports Thursday, Dec 17 amid ongoing restructuring pressure and a consumer backdrop strained by 3.7% inflation and newly raised interest rates. Any shortfall in direct-to-consumer demand or gross margins could extend downside.',
          keyRisk:
            'Stronger-than-expected holiday sell-through, inventory discipline, or upbeat turnaround commentary could spark a bounce.',
          sources: ['investing.com', 'tipranks.com', 'stocktitan.net'],
        },
        {
          ticker: 'KMX',
          company: 'CarMax, Inc.',
          sector: 'Consumer Discretionary / Auto Retail',
          price: '$51.83',
          move: '+3.58%',
          thesis:
            'Heading into upcoming earnings, CarMax faces direct headwinds from the Fed’s fresh rate hike and 2027 tightening outlook, keeping auto-loan rates elevated and pressuring affordability and credit reserves. Quantitative models flag downside risk after Friday’s bounce.',
          keyRisk:
            'Better used-car unit volumes, stabilizing auto-finance credit performance, or strong Wednesday retail sales could squeeze shorts higher.',
          sources: ['investing.com', 'tickeron.com', 'forex.com'],
        },
      ],
      disclaimer:
        'This summary is automated market research and commentary for informational purposes only and is not personalized financial or investment advice.',
    },
  ],
};

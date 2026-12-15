/*
 * Data for stock_market.html — Daily U.S. Stock Market Summary (5-day rolling history).
 *
 * EDIT THIS FILE (or run scripts/update_stocks.mjs), not the HTML.
 * See UPDATE_GUIDE.md for the weekday 2:00 PM PT launchd job and retention rules,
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
  lastUpdated: '2026-12-14',
  maxReports: 5,

  reports: [
    {
      "date": "2026-12-14",
      "asOfSession": "Monday, Dec 14, 2026",
      "generatedAt": "2026-12-15T01:54:24.192Z",
      "snapshot": [
        {
          "name": "S&P 500",
          "value": "6,984.58",
          "change": "-1.15% (-81.59 pts)",
          "direction": "down",
          "takeaway": "Slipped back below the key 7,000 level after early rebound gains faded amid hawkish Federal Reserve repricing and AI infrastructure spending jitters."
        },
        {
          "name": "Nasdaq Composite",
          "value": "23,308.75",
          "change": "-1.18% (-279.21 pts)",
          "direction": "down",
          "takeaway": "Led major index declines as investors scrutinized debt-heavy AI data center capital expenditures and higher-for-longer interest rate pressures on growth multiples."
        },
        {
          "name": "Dow Jones Industrial Average",
          "value": "48,499.55",
          "change": "-1.01% (-494.33 pts)",
          "direction": "down",
          "takeaway": "Lost nearly 500 points as broad risk-off selling and Boeing's 777X engine setback weighed on blue-chip industrials and financials."
        },
        {
          "name": "Russell 2000",
          "value": "2,620.58",
          "change": "-0.97% (-25.58 pts)",
          "direction": "down",
          "takeaway": "Retreated alongside large caps as elevated borrowing costs and a 4.00%–4.25% federal funds rate kept pressure on rate-sensitive small-cap equities."
        },
        {
          "name": "10-Year U.S. Treasury Yield",
          "value": "4.85%",
          "change": "-3 bps",
          "direction": "down",
          "takeaway": "Eased modestly from Friday's 4.88% close on safe-haven demand during the afternoon equity slide, though yields remained elevated following last week's Fed hike."
        },
        {
          "name": "CBOE VIX",
          "value": "24.61",
          "change": "+5.85% (+1.36 pts)",
          "direction": "up",
          "takeaway": "Pushed further above 24 as afternoon equity weakness and looming inflation, retail sales, and Micron earnings fueled demand for near-term downside hedges."
        }
      ],
      "topNews": [
        {
          "headline": "Oracle Beats Q2 FY27 Estimates as AI Cloud Infrastructure Revenue Surges 146% YoY",
          "summary": "Oracle (ORCL) reported Q2 FY27 revenue of $22.09 billion (+38% YoY) and adjusted EPS of $2.04 after Monday's close, topping consensus estimates of $21.32 billion and $1.89. Cloud Infrastructure (IaaS) revenue jumped 146% YoY to $10.04 billion and Remaining Performance Obligations rose to $638 billion, though aggressive AI data-center spending pushed quarterly free cash flow to -$24.4 billion. Shares climbed 4%–6% after hours following a +1.46% regular-session close at $98.60 after management projected moderating cash burn in the second half.",
          "marketImpact": "Oracle's massive backlog and rapid cloud acceleration help counter growing skepticism over AI infrastructure return on investment, offering a potential stabilizer for mega-cap tech ahead of Micron's earnings.",
          "date": "2026-12-14",
          "sources": [
            "oracle.com",
            "investing.com",
            "stockanalysis.com",
            "marketbeat.com"
          ]
        },
        {
          "headline": "U.S. Stocks Reverse Morning Gains Amid Hawkish Fed Outlook and AI Financing Scrutiny",
          "summary": "Major U.S. benchmarks erased early advances to close down roughly 1% on Monday, pushing the S&P 500 under 7,000 and lifting the VIX to 24.61. Markets continued digesting the Federal Reserve's unanimous December 9 rate hike to 4.00%–4.25% and a hawkish 2027 dot plot signaling two additional hikes, with Fed Chair Kevin Warsh pushing back against expectations of a \"Fed put.\" Credit-sensitive neocloud and AI data center operators suffered steep declines amid intensifying scrutiny over debt-funded infrastructure buildouts.",
          "marketImpact": "Higher-for-longer monetary policy and near-5% long-term yields are compressing equity valuations and raising funding costs for capital-intensive AI and growth companies.",
          "date": "2026-12-14",
          "sources": [
            "federalreserve.gov",
            "nasdaq.com",
            "investing.com",
            "fool.com",
            "cnn.com"
          ]
        },
        {
          "headline": "Boeing Slides on 777X Engine Setback While Netflix Falls on FIFA World Cup Rights Costs",
          "summary": "Boeing (BA) fell 4.30% to $153.00 after GE Aerospace announced that a proposed fix for the GE9X engine's mid-seal failed validation testing, raising fresh 777X delay concerns. Meanwhile, Netflix (NFLX) slid 4.01% to $59.41 after Jefferies lowered its price target from $85 to $80 and investors weighed cash-flow pressure from its reported $3.5B–$4.0B deal for 2030 and 2034 Men's FIFA World Cup U.S. broadcast rights. Conversely, Tesla (TSLA) gained 3.84% to $362.57 after adding China to its global support page for monthly FSD Supervised subscriptions.",
          "marketImpact": "Sharp single-stock moves highlight heightened investor intolerance for execution delays and heavy upfront spending in a rising-rate regime.",
          "date": "2026-12-14",
          "sources": [
            "stockanalysis.com",
            "nasdaq.com",
            "tipranks.com",
            "investing.com",
            "fool.com"
          ]
        }
      ],
      "weekAhead": [
        {
          "event": "November U.S. Producer Price Index (PPI)",
          "dateAndTime": "Tuesday, Dec 15, 2026 at 8:30 AM ET",
          "expectation": "Consensus expects headline PPI at -0.2% m/m (down from +0.3% prior, aided by lower energy costs) and Core PPI at +0.2% m/m.",
          "impact": "An upside surprise in Core PPI would validate the Fed's hawkish 2027 tightening path and risk pushing 10-year yields toward 5.0%, whereas a benign reading could offer rate-sensitive equities near-term relief.",
          "sources": [
            "investing.com",
            "financecalendar.com",
            "tradingeconomics.com"
          ]
        },
        {
          "event": "November U.S. Advance Retail Sales",
          "dateAndTime": "Wednesday, Dec 16, 2026 at 8:30 AM ET",
          "expectation": "Headline retail sales are forecast around +0.7% m/m (with some bank desks closer to +0.1% due to softer gasoline prices), while ex-autos estimates span -0.1% to +0.6% m/m.",
          "impact": "Serves as a key gauge of holiday consumer spending under 4.00%–4.25% policy rates; overly hot demand could stoke Fed tightening fears, while a sharp miss would revive growth concerns.",
          "sources": [
            "investing.com",
            "rbc.com",
            "tradingeconomics.com"
          ]
        },
        {
          "event": "Micron Technology (MU) Q1 FY27 Earnings & December Quadruple Witching",
          "dateAndTime": "Thursday, Dec 17, 2026 (after close, 4:30 PM ET call) & Friday, Dec 18, 2026",
          "expectation": "Micron consensus calls for non-GAAP EPS of ~$38.28–$38.32 on revenue of ~$61.83B–$61.99B (versus guidance of $38.15 EPS and $61.5B ± $1.5B revenue), followed by quarterly options and futures expiration Friday.",
          "impact": "As a bellwether for AI high-bandwidth memory (HBM) demand and pricing power, Micron's report will heavily influence semiconductor and AI sentiment directly into high-volume quadruple witching rebalancing.",
          "sources": [
            "micron.com",
            "nasdaq.com",
            "marketbeat.com",
            "alphastreet.com"
          ]
        }
      ],
      "sentiment": {
        "rating": "Cautiously Bearish",
        "confidence": "Medium",
        "horizon": "Next 7 days",
        "drivers": [
          "Hawkish Fed & Elevated Yields: Following the Federal Reserve's unanimous 25 bps hike to 4.00%–4.25% on Dec 9 and a dot plot projecting two more hikes in 2027, the 10-year Treasury yield holds near 4.85%, keeping valuation pressure elevated ahead of Tuesday's PPI and Wednesday's retail sales.",
          "AI Capex & Earnings Bifurcation: While Oracle's Q2 FY27 cloud beat (+146% IaaS YoY) affirms AI demand, its -$24.4B free cash flow and scrutiny over debt-funded data center operators leave tech sensitive heading into Micron's Thursday earnings.",
          "Weak Market Breadth: Monday's failed morning rebound turned into broad risk-off selling across large caps (S&P 500 back below 7,000, Dow down 494 points) and small caps (Russell 2000 -0.97%), signaling fragile institutional conviction.",
          "Elevated Volatility & Expiration Flows: With the VIX climbing 5.85% to 24.61 and quarterly quadruple witching arriving Friday, Dec 18, options hedging and year-end portfolio rebalancing are likely to amplify intraday swings."
        ],
        "invalidationRisk": "A softer-than-expected Core PPI and cooler retail sales report paired with a decisive beat-and-raise from Micron (MU) could pull 10-year yields below 4.70% and ignite a short-covering rally back above S&P 500 7,050."
      },
      "bullishStocks": [
        {
          "ticker": "ORCL",
          "company": "Oracle Corporation",
          "sector": "Technology",
          "price": "$98.60",
          "move": "+1.46% regular session (+4% to +6% after hours)",
          "thesis": "Oracle delivered a strong Q2 FY27 earnings beat after Monday's close, with revenue rising 38% YoY to $22.09B, Cloud Infrastructure (IaaS) surging 146% YoY to $10.04B, and Remaining Performance Obligations reaching $638B. Management's expectation that free cash flow burn will moderate in the second half of FY27 positions the stock for bullish follow-through and potential analyst estimate revisions this week.",
          "keyRisk": "Quarterly free cash flow of -$24.4B and heavy AI data-center capital intensity could trigger profit-taking if Treasury yields push higher or credit concerns around AI infrastructure funding intensify.",
          "sources": [
            "oracle.com",
            "investing.com",
            "fool.com",
            "stockanalysis.com"
          ]
        },
        {
          "ticker": "TSLA",
          "company": "Tesla, Inc.",
          "sector": "Consumer Discretionary",
          "price": "$362.57",
          "move": "+3.84%",
          "thesis": "Tesla bucked Monday's broad market sell-off after updating its global support page to add China to regions eligible for monthly Full Self-Driving (FSD) Supervised subscriptions, building on early-December software rollouts to HW4 vehicles in mainland China. Unlocking recurring, high-margin autonomous software revenue in one of its largest markets serves as a powerful near-term catalyst for margins and investor sentiment.",
          "keyRisk": "Delays in full mainland China regulatory approval for unsupervised FSD features, intensifying EV price competition, or broader high-beta tech de-risking could swiftly unwind recent gains.",
          "sources": [
            "investing.com",
            "tradingview.com",
            "fool.com"
          ]
        },
        {
          "ticker": "DDOG",
          "company": "Datadog, Inc.",
          "sector": "Technology",
          "price": "$178.02",
          "move": "+7.66%",
          "thesis": "Datadog staged a sharp reversal Monday as investors rotated back into high-growth cloud observability software names following an early-December pullback, supported by recent Gartner Magic Quadrant leadership recognition and expanding AI observability adoption. Strong relative strength against a down Nasdaq and ongoing momentum around Bits AI products position DDOG for continued upside if Oracle's cloud beat lifts enterprise software sentiment.",
          "keyRisk": "Renewed multiple compression from 10-year Treasury yields near 4.85%, softer enterprise IT spending commentary, or routine insider Rule 10b5-1 selling could cap near-term upside.",
          "sources": [
            "investing.com",
            "seekingalpha.com",
            "gurufocus.com"
          ]
        }
      ],
      "bearishStocks": [
        {
          "ticker": "BA",
          "company": "The Boeing Company",
          "sector": "Industrials",
          "price": "$153.00",
          "move": "-4.30%",
          "thesis": "Boeing dropped sharply Monday after GE Aerospace disclosed that a proposed durability fix for the GE9X engine's mid-seal failed validation testing, forcing an alternative redesign for the 777X program. Renewed wide-body certification delays threaten delivery schedules and cash-flow recovery while higher interest rates keep pressure on Boeing's leveraged balance sheet.",
          "keyRisk": "A faster-than-anticipated alternative GE9X engine fix from GE Aerospace, major commercial jet orders, or accelerating 737 MAX production could spark a sharp relief rally.",
          "sources": [
            "stockanalysis.com",
            "247wallst.com",
            "fool.com"
          ]
        },
        {
          "ticker": "NFLX",
          "company": "Netflix, Inc.",
          "sector": "Communication Services",
          "price": "$59.41",
          "move": "-4.01%",
          "thesis": "Netflix declined Monday after Jefferies cut its 12-month price target from $85 to $80 and investors weighed the margin impact of a reported $3.5B–$4.0B deal for U.S. broadcast rights to the 2030 and 2034 Men's FIFA World Cups. Rising long-term sports rights commitments and broader internet-sector caution create near-term free cash flow and valuation overhang in a tighter rate environment.",
          "keyRisk": "Stronger-than-expected ad-tier monetization, live-event subscriber growth, or Street analysts defending roughly 29%–34% implied upside to average targets could drive a quick rebound.",
          "sources": [
            "nasdaq.com",
            "tipranks.com",
            "gurufocus.com"
          ]
        },
        {
          "ticker": "LCID",
          "company": "Lucid Group, Inc.",
          "sector": "Consumer Discretionary",
          "price": "$2.76",
          "move": "-7.38%",
          "thesis": "Lucid tumbled after announcing an NHTSA recall of 27,826 Lucid Air sedans (2022–2026 models) over front passenger airbag module defects alongside reports that Chief Manufacturing Officer Adrian Price and Middle East President Faisal Sultan have departed. Losing two senior executives overseeing the Saudi Arabian plant's transition for its upcoming midsize vehicle heightens execution, warranty-cost, and equity dilution risks.",
          "keyRisk": "Additional capital backing from Saudi Arabia's Public Investment Fund (PIF), faster-than-expected recall remediation, or short-covering in heavily shorted EV stocks could trigger abrupt upside spikes.",
          "sources": [
            "fool.com",
            "autoblog.com",
            "kbb.com"
          ]
        }
      ],
      "disclaimer": "For informational purposes only; this market summary does not constitute financial, investment, tax, or legal advice."
    },
    {
      "date": "2026-12-13",
      "asOfSession": "Friday, Dec 11, 2026",
      "generatedAt": "2026-12-13T19:15:00-08:00",
      "snapshot": [
        {
          "name": "S&P 500",
          "value": "7,066.17",
          "change": "+0.28%",
          "direction": "up",
          "takeaway": "Modest rebound after Thursday's -2.91% post-Fed/CPI sell-off."
        },
        {
          "name": "Nasdaq Composite",
          "value": "23,587.96",
          "change": "+1.09%",
          "direction": "up",
          "takeaway": "Led gains on Broadcom's earnings rally and a chip bounce."
        },
        {
          "name": "Dow Jones",
          "value": "48,993.88",
          "change": "-0.31%",
          "direction": "down",
          "takeaway": "Lagged following Thursday's 1,580+ point slide (-3.13%)."
        },
        {
          "name": "Russell 2000",
          "value": "2,646.16",
          "change": "-0.26%",
          "direction": "down",
          "takeaway": "Small caps stayed pressured by higher-for-longer borrowing costs."
        },
        {
          "name": "10-Year Treasury",
          "value": "~4.88%",
          "change": "-4 to -5 bps",
          "direction": "down",
          "takeaway": "Eased slightly Friday but remains elevated near cycle highs after the Fed hike."
        },
        {
          "name": "CBOE VIX",
          "value": "23.25–23.94",
          "change": "-8% to -11%",
          "direction": "down",
          "takeaway": "Cooled from Thursday's spike, yet remains above 20, signaling choppy conditions."
        }
      ],
      "topNews": [
        {
          "headline": "Hawkish Federal Reserve Rate Hike & Sticky 3.7% CPI Dent Year-End Rally Hopes",
          "summary": "The Federal Reserve delivered a unanimous 25 bps rate hike lifting the target range to 4.00%–4.25%, while its updated dot plot pointed to at least 50 bps more in 2027 (median year-end forecast 4.6%). Paired with November CPI at 3.7% YoY, the hawkish shift sparked a steep Thursday sell-off before Friday stabilization.",
          "marketImpact": "Higher-for-longer rates compress equity multiples, weigh on debt-heavy and small-cap companies, and put a traditional Santa Claus rally at risk.",
          "date": "2026-12-12",
          "sources": [
            "schwab.com",
            "forex.com",
            "federalreserve.gov",
            "moneywise.com"
          ]
        },
        {
          "headline": "AI Infrastructure Financing Jitters Split Tech Winners from Losers",
          "summary": "Concerns over leveraged AI data-center builds grew after Nscale paused construction on an Nvidia-backed West Virginia site over financing hurdles, keeping Nvidia and server names under scrutiny. Conversely, Broadcom (AVGO) rallied +8.72% Friday after posting $35.4B fiscal Q4 revenue and strong custom-AI-chip guidance.",
          "marketImpact": "Investors are rotating away from debt-reliant or policy-exposed hardware and rewarding cash-generative custom silicon leaders.",
          "date": "2026-12-12",
          "sources": [
            "cnn.com",
            "fool.com",
            "oninvest.com"
          ]
        },
        {
          "headline": "Crude Oil Slides Below $85/bbl on 2027 Oversupply & Growth Concerns",
          "summary": "Brent crude dropped below $85 per barrel in a sharp weekly slide driven by global demand concerns, 2027 oversupply projections, and easing Middle East risk premiums. Energy stocks lagged while airlines and consumer-transport names saw input-cost relief.",
          "marketImpact": "Cheaper energy could help cool headline inflation over coming months, partially offsetting hawkish Fed pressure on consumer spending.",
          "date": "2026-12-12",
          "sources": [
            "youtube.com"
          ]
        }
      ],
      "weekAhead": [
        {
          "event": "November PPI & Advance Retail Sales",
          "dateAndTime": "Tue, Dec 15 (PPI) & Wed, Dec 16 (Retail Sales)",
          "expectation": "Headline PPI expected -0.2% to -0.3% m/m; Retail Sales forecast around +0.6% m/m.",
          "impact": "Cooler PPI would calm inflation fears from last week’s 3.7% CPI; overly hot Retail Sales could push 10-year yields closer to 5%.",
          "sources": [
            "fedratecalc.com",
            "unusualwhales.com",
            "talkmarkets.com",
            "newyorkfed.org"
          ]
        },
        {
          "event": "Heavyweight Earnings: ORCL, MU, ACN & NKE",
          "dateAndTime": "ORCL Mon Dec 14 (after close); MU, ACN & NKE Thu Dec 17",
          "expectation": "Focus on Oracle AI capex & debt execution, Micron HBM demand, Accenture IT budgets, and Nike turnaround progress.",
          "impact": "Oracle and Micron will act as the week’s primary referendum on whether AI infrastructure demand is accelerating or hitting a financing wall.",
          "sources": [
            "stocktitan.net",
            "tipranks.com",
            "tickeron.com",
            "yelza.com"
          ]
        },
        {
          "event": "ECB & Bank of England Rate Decisions + Triple-Witching Expiration",
          "dateAndTime": "Thu, Dec 17 (ECB & BoE) & Fri, Dec 18 (Triple-Witching)",
          "expectation": "Markets watch whether European central banks echo the Fed’s hawkish path amid softer regional growth.",
          "impact": "Policy divergence can move the U.S. dollar and global yields sharply, while Friday’s triple-witching amplifies volume and intraday swings.",
          "sources": [
            "yelza.com",
            "litefinance.org",
            "senntric.com"
          ]
        }
      ],
      "sentiment": {
        "rating": "Cautiously Bearish",
        "confidence": "Medium",
        "horizon": "Next 7 days",
        "drivers": [
          "Newly hiked 4.00%–4.25% fed funds rate, hawkish 2027 dot plot (4.6%), and ~4.88% 10-year yield.",
          "VIX remains elevated above 23 heading into December triple-witching options expiration Friday.",
          "Narrow market breadth: Nasdaq +1.09% Friday contrasted with red closes in Dow (-0.31%) and Russell 2000 (-0.26%).",
          "Asymmetric AI capex headline risk ahead of Oracle (Monday) and Micron (Thursday) earnings."
        ],
        "invalidationRisk": "A cooler-than-expected PPI print paired with upbeat AI guidance from both Oracle and Micron could pull yields lower and spark a sharp year-end relief rally."
      },
      "bullishStocks": [
        {
          "ticker": "AVGO",
          "company": "Broadcom Inc.",
          "sector": "Technology / Semiconductors",
          "price": "$350.80",
          "move": "+8.72%",
          "thesis": "Fiscal Q4 revenue surged to $35.4B with strong custom AI accelerator guidance backed by Google demand, cementing leadership while rivals face financing doubts. Post-earnings institutional follow-through favors cash-generative custom silicon.",
          "keyRisk": "Profit-taking after a nearly 9% single-day jump or sympathy pullbacks if Oracle or Micron disappoint on AI spending.",
          "sources": [
            "fool.com",
            "stocktitan.net"
          ]
        },
        {
          "ticker": "MU",
          "company": "Micron Technology, Inc.",
          "sector": "Technology / Memory Chips",
          "price": "$756.75",
          "move": "+6.62%",
          "thesis": "Reports fiscal Q1 results on Thursday, Dec 17, with structural high-bandwidth memory (HBM) demand and pricing power for AI servers remaining a top institutional bull theme. Friday’s +6.62% rally signals buyers stepping back in ahead of the print.",
          "keyRisk": "Any hint of HBM supply catching up, margin compression, or cautious 2027 capex commentary could trigger a sharp post-earnings reversal.",
          "sources": [
            "fool.com",
            "wallstreetzen.com",
            "tipranks.com",
            "tickeron.com"
          ]
        },
        {
          "ticker": "ACN",
          "company": "Accenture plc",
          "sector": "Technology / IT Consulting",
          "price": "$238.93",
          "move": "-0.47%",
          "thesis": "Reports Thursday, Dec 17 and stands out as a lower-leverage enterprise AI implementation play as strategists rotate toward defensive quality. Solid bookings or steady FY27 guidance could attract capital in a choppy tape.",
          "keyRisk": "Tighter corporate IT consulting budgets under higher interest rates could weigh on bookings growth or forward guidance.",
          "sources": [
            "stockanalysis.com",
            "stocktitan.net",
            "tickeron.com",
            "tipranks.com"
          ]
        }
      ],
      "bearishStocks": [
        {
          "ticker": "ORCL",
          "company": "Oracle Corporation",
          "sector": "Technology / Cloud Software",
          "price": "$97.18",
          "move": "+0.43%",
          "thesis": "Reports Monday evening (Dec 14) amid acute Wall Street scrutiny over debt-funded AI data-center capex and higher borrowing costs. Quantitative and analyst models flag elevated print risk if capital outlays outpace near-term cloud cash conversion.",
          "keyRisk": "A clean beat on OCI cloud growth and backlog with disciplined capex guidance could trigger a sharp relief rally.",
          "sources": [
            "seekingalpha.com",
            "tickeron.com",
            "stocktitan.net",
            "cnn.com"
          ]
        },
        {
          "ticker": "NKE",
          "company": "NIKE, Inc.",
          "sector": "Consumer Discretionary / Apparel",
          "price": "$34.16",
          "move": "+0.21%",
          "thesis": "Reports Thursday, Dec 17 amid ongoing restructuring pressure and a consumer backdrop strained by 3.7% inflation and newly raised interest rates. Any shortfall in direct-to-consumer demand or gross margins could extend downside.",
          "keyRisk": "Stronger-than-expected holiday sell-through, inventory discipline, or upbeat turnaround commentary could spark a bounce.",
          "sources": [
            "investing.com",
            "tipranks.com",
            "stocktitan.net"
          ]
        },
        {
          "ticker": "KMX",
          "company": "CarMax, Inc.",
          "sector": "Consumer Discretionary / Auto Retail",
          "price": "$51.83",
          "move": "+3.58%",
          "thesis": "Heading into upcoming earnings, CarMax faces direct headwinds from the Fed’s fresh rate hike and 2027 tightening outlook, keeping auto-loan rates elevated and pressuring affordability and credit reserves. Quantitative models flag downside risk after Friday’s bounce.",
          "keyRisk": "Better used-car unit volumes, stabilizing auto-finance credit performance, or strong Wednesday retail sales could squeeze shorts higher.",
          "sources": [
            "investing.com",
            "tickeron.com",
            "forex.com"
          ]
        }
      ],
      "disclaimer": "This summary is automated market research and commentary for informational purposes only and is not personalized financial or investment advice."
    }
  ],
};

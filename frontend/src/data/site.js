// Central content + media for the FloGuard site.

export const COMPANY = {
  name: "FloGuard",
  legal: "FloGuard, LLC",
  tagline: "Smart drainage systems for Florida homes.",
  phone: "(386) 259-0023",
  phoneHref: "tel:+13862590023",
  smsHref: "sms:+13862590023",
  email: "sales@floguardfl.com",
  emailHref: "mailto:sales@floguardfl.com",
  website: "FloGuardFL.com",
  address: "5114 S Ridgewood Ave, Port Orange, FL 32127",
  // Nominatim geocode for 5114 S Ridgewood Ave, Port Orange, FL 32127
  geo: { latitude: 29.1288, longitude: -80.9802 },
  hours: "Mon–Fri · 8:00 AM – 5:00 PM",
  rating: "5.0",
  reviewCount: "2",
  mapEmbed:
    "https://www.google.com/maps?q=5114+S+Ridgewood+Ave,+Port+Orange,+FL+32127&output=embed",
  mapUrl:
    "https://www.google.com/maps/search/?api=1&query=5114+S+Ridgewood+Ave,+Port+Orange,+FL+32127",
  // Entity graph / sameAs — paste live profile URLs as citations go live (see docs/OFFSITE-PRIORITY-PLAN.md)
  // Keep in sync with Google ratingCount when reviews grow
  sameAs: [
    "https://www.facebook.com/FloGuardLLC/",
    "https://www.google.com/maps/search/?api=1&query=5114+S+Ridgewood+Ave,+Port+Orange,+FL+32127",
    // "https://www.yelp.com/biz/YOUR_BIZ",
    // "https://www.bbb.org/us/fl/.../YOUR_BIZ",
    // "https://g.page/YOUR_GBP",
  ],
};

export const IMAGES = {
  // First-party brand assets (also used for favicon + Google Organization logo schema)
  // logo.webp is 96px — matches navbar/footer display size (~28–36px CSS)
  logo: "/images/logo.webp",
  logoPng: "/images/logo.png",
  logoIcon: "/images/logo-icon.webp",
  logoSchema: "/images/logo-schema.png",

  // Prefer WebP for delivery; JPGs remain for OG/social crawlers where needed
  storm: "/images/storm.webp",
  diagram: "/images/diagram.webp",
  heroPoster: "/images/hero-poster.webp",
  heroPosterJpg: "/images/hero-poster.jpg",
  crew: "/images/crew.webp",
  case1Before: "/images/case1-before.webp",
  case1After: "/images/case1-after.webp",
  case2Before: "/images/case2-before.webp",
  case2After: "/images/case2-after.webp",
  case3Before: "/images/case3-before.webp",
  case3After: "/images/case3-after.webp",
  case4Before: "/images/case4-before.webp",
  case4After: "/images/case4-after.webp",
  frenchDrain: "/images/french-drain.webp",
  sumpPump: "/images/sump-pump.webp",
  catchBasin: "/images/catch-basin.webp",
  foundation: "/images/foundation.webp",
  landscaped: "/images/landscaped.webp",
  yardDry: "/images/yard-dry.webp",
  blogStormAlt: "/images/blog-storm-alt.webp",
  caseStudiesHero: "/images/case-studies-hero.webp",
  contactBefore: "/images/contact-before.webp",
  contactAfter: "/images/contact-after.webp",
  before: "/images/before.webp",
  after: "/images/after.webp",
};

export const NAV_LINKS = [
  { label: "Home", to: "/" },
  { label: "How It Works", to: "/process" },
  { label: "Services", to: "/services" },
  { label: "Areas", to: "/areas" },
  { label: "Results", to: "/case-studies" },
  { label: "Blog", to: "/blog" },
  { label: "About", to: "/about" },
  { label: "Contact", to: "/contact" },
];

export const STATS = [
  { value: 100, suffix: "+", label: "Yards Protected" },
  { value: 5.0, suffix: "★", label: "Google Rating", decimals: 1 },
  { value: 24, suffix: "hr", label: "Response Time" },
  { value: 0, suffix: "", label: "Assessment fee ($)" },
];

export const SERVICE_AREAS = [
  "Port Orange", "Daytona Beach", "New Smyrna Beach", "Ormond Beach",
  "Sanford", "Orlando", "DeLand", "Deltona", "Lake Mary", "Winter Park",
  "Edgewater", "DeBary",
];

export const SERVICES = [
  {
    id: "exterior",
    slug: "french-drains",
    updated: "2026-07-22", // last real content edit — feeds sitemap <lastmod>
    title: "Exterior French Drains",
    blurb:
      "Perimeter trench systems that intercept surface runoff and groundwater before it reaches your foundation or pools on the lawn. Contains perforated pipe in clean gravel wrapped with filter fabric to keep sediment out.",
    image: IMAGES.case1Before,
    features: ["Custom trench + slope design", "Filter fabric + clean gravel", "Perforated collection pipe"],
    span: "wide",
    seoTitle: "French Drain Installation Central Florida | FloGuard",
    seoDescription:
      "Professional exterior French drain installation for Central Florida homes. Filter fabric, clean gravel, and proper slope for high water tables. Free assessments in Daytona, Port Orange, Orlando.",
    answerFirst:
      "An exterior French drain is a fabric-lined, gravel-filled trench with perforated pipe that intercepts groundwater and surface runoff before it reaches your foundation. In Central Florida’s high water table and flat lots, it is usually paired with a sump pump so water can be lifted to a safe discharge.",
    longContent: [
      "Florida homes often sit on sandy soils over a water table only a few feet down. After summer storms, hydrostatic pressure pushes water toward slabs and crawlspaces. A correctly engineered French drain lowers that pressure zone around the perimeter so groundwater is intercepted before it soaks foundations, lanais, and low yards.",
      "We size trench depth, pipe diameter (typically 4\" perforated), slope, and discharge path for your lot — never a one-size kit. Filter fabric is non-negotiable in Florida sand or the system clogs within seasons. Clean gravel (not leftover fill) wraps the pipe so water can enter freely while sediment stays out.",
      "Typical perimeter systems run 150–350 linear feet. Complex yards may need catch basins, downspout tie-ins, or dual trenches. Every install includes clean gravel, proper backfill, and landscape restoration so the system is invisible when finished.",
      "Central Florida’s conditions are uniquely hard on drainage: water tables often sit 2–6 feet below grade, lots are flat so gravity alone rarely finishes the job, and summer storms can dump 2+ inches per hour. Sandy soils drain quickly but allow fines to migrate into poorly wrapped pipe. That is why FloGuard designs each exterior French drain around measured low spots, runoff paths, and a reliable discharge — usually a sump pump that lifts water to a code-compliant outlet 10–20+ feet from the foundation.",
      "Materials matter as much as layout. We use perforated collection pipe, non-woven filter fabric rated for sand, washed stone, sealed transitions where the drain meets a sump or solid discharge line, and check valves on pump systems so water cannot siphon back. Cheap installs skip fabric, undersize pipe, or dump water next to the slab — failures that show up after one or two rainy seasons as clogged trenches and standing water again.",
      "What the process looks like on your property: free on-site assessment and water-path mapping; custom trench and slope design; clean dig with utility awareness; pipe, gravel, and fabric install; connection to sump or approved discharge; backfill and turf or bed restoration; walkthrough so you know how to test and maintain the system. Most residential perimeter French drains install in 1–3 days depending on access, soil, and length.",
      "Pricing for professional French drain work in the Daytona–Orlando corridor typically falls between about $3,500 for simpler runs and $12,000+ when a full perimeter system includes sump, long discharge, or battery backup. Exact numbers require walking the lot — phone quotes cannot account for water table, roots, utilities, or HOA constraints. We quote after assessment with a clear scope, not a vague per-foot guess.",
      "Exterior French drains are the right fit when water attacks from the yard and foundation edge: chronic pooling along the slab, soft soil after storms, erosion along beds or retaining walls, or downspouts that overload a low corner. Interior drains and sumps handle crawlspace seepage; many homes need both. If you are comparing options, start with our cost guide and process pages, then book a free assessment so we can recommend the engineered combination for your soil and storms.",
    ],
    faqs: [
      { q: "How much does a French drain cost in Central Florida?", a: "Most professional French drain + sump systems for a single-family home fall between $4,500 and $12,000 depending on trench length, sump needs, and discharge run. We quote only after a free on-site assessment." },
      { q: "Do I need a sump pump with my French drain?", a: "On flat Central Florida lots and high water tables, gravity alone often cannot move water far enough. Most FloGuard exterior systems include or connect to a sump for reliable discharge." },
      { q: "Will my yard look torn up?", a: "We dig, install, backfill, and restore turf and beds. When complete, the system is underground and the lawn looks continuous." },
      { q: "How long does installation take?", a: "Many residential perimeter systems install in 1–3 days depending on access, soil, and scope. You get a clear schedule at assessment." },
    ],
  },
  {
    id: "interior",
    slug: "sump-pumps",
    updated: "2026-08-25", // last real content edit — feeds sitemap <lastmod>
    title: "Interior Drains + Sump Pumps",
    blurb:
      "For crawlspaces and low, flat lots: a sub-surface drain routed to a sump basin that automatically lifts water to a safe discharge. The active defense when gravity alone isn’t enough. A waterproof basin collects water; a submersible pump with float switch pushes it far away.",
    image: IMAGES.case2Before,
    features: ["Automatic float-switch pumps", "Sealed basin + discharge line", "Battery / monitoring options"],
    span: "tall",
    seoTitle: "Sump Pump Installation Florida | Crawlspace Drainage | FloGuard",
    seoDescription:
      "Sump pump and interior drain installation for Florida crawlspaces and flat lots. Battery backup options for hurricanes. Free assessments across Central Florida.",
    answerFirst:
      "A sump pump system collects water in a sealed basin and automatically pumps it to a safe discharge when the float switch rises — typically $1,500–$4,000 installed alone, or $5,500–$8,500 as part of a complete French drain + sump system. On flat Central Florida lots with wet-season water tables around 40–60 inches down, it is usually the only way water actually leaves the property — and on lots with real fall to a legal outlet, it’s a waste of money. We’ll tell you which lot you have.",
    longContent: [
      "Interior drains capture water under the home before it pools in the crawlspace. Water flows by gravity to the sump pit; the pump then forces it out a solid discharge line to an approved location 10–20+ feet from the foundation. That last part — the powered lift to a legal discharge — is what separates a sump system from every gravity-only fix, and it’s why sumps are standard equipment on Central Florida’s flat lots.",
      "Here’s the honest version of the question most contractors won’t answer directly: does a sump pump even make sense in Florida? It depends on two measurements, not on sales pressure. First, the wet-season water table. USDA soil mapping for the sands under coastal Volusia puts the summer water table around 40–60 inches below grade — and shallower near the coast and in flatwoods pockets. When groundwater rides that high, a gravity trench has nowhere to send water, and a sump is the only outlet that works in September, when it matters. Second, fall to a legal discharge point. If your lot genuinely drops from the problem area to a swale or approved outlet, gravity can finish the job — and a sump is an unnecessary expense we won’t sell you.",
      "The decision table we actually use: standing water plus a high wet-season table plus no usable slope → sump system. Damp crawlspace with limited exterior access → interior drain to a sump. Real fall to a legal outlet and surface-only ponding → gravity French drain or grading, no sump. If an estimator specs a sump without measuring water table behavior and discharge fall, they’re quoting a product, not designing a system.",
      "What a complete FloGuard sump installation includes: a sealed basin sized for inflow (not a bucket-sized pit that short-cycles the pump), a submersible pump with float switch matched to head height and run length, a check valve so discharged water can’t siphon back, a solid — not perforated — discharge line to a code-compliant outlet, and clean electrical with a dedicated circuit. Undersized basins and missing check valves are the two shortcuts that kill cheap installs within a season or two.",
      "Hurricane season is the stress test. Storms take out grid power at exactly the moment groundwater peaks — which is why we recommend battery backup or dual-pump setups for homes that flood hard. A backup pump that runs a few hours through an outage is the difference between a dry slab and a flooded crawlspace during a September tropical system. Smart monitoring is available so you know the pump cycled overnight instead of guessing.",
      "Where the water goes is a legal question, not just a plumbing one. Discharge must reach an approved location — a swale, storm connection, or low area on your own lot well away from the foundation. Volusia County code prohibits sending harmful runoff onto adjacent property, and cities like Port Orange require a right-of-way permit for any line that touches public ROW. We design the discharge path first, then the system that feeds it — and we handle the city conversation when a project touches public right-of-way.",
      "Maintenance reality: a sump pump is a mechanical device that sits idle for months and then has to work flawlessly for a week straight. Pour-test it monthly (a bucket of water in the basin should kick the float and clear the pit), and have it professionally checked yearly before the May–October wet season — float, check valve, discharge line, battery health, and sediment in the basin. Florida’s fine sand finds its way into everything; a basin cleaning at the right time is vastly cheaper than a burned-out pump during a storm.",
      "This service is ideal when yards are too flat for gravity-only discharge, when crawlspaces stay damp through the wet season, when exterior trenching access is limited — and it’s the wrong buy when your lot has real fall to a legal outlet. A free on-site assessment settles which one you have; that’s why we don’t quote sump systems over the phone.",
    ],
    faqs: [
      { q: "Do I need a battery backup sump pump in Florida?", a: "Strongly recommended. Hurricanes and storms often knock out power exactly when groundwater rises. Battery backups keep the pump running when the grid is down." },
      { q: "How often should a sump pump be serviced?", a: "Test monthly by pouring water into the pit. Professional service at least once a year — ideally before rainy/hurricane season." },
      { q: "Can a sump pump stop all flooding?", a: "It dramatically reduces foundation and crawlspace moisture from groundwater and storm soak. It does not stop major storm surge or river flooding above the home’s openings." },
      { q: "Where does the water discharge?", a: "To a code-compliant location: swale, storm system, or lower area far from the foundation — never dumping against a neighbor’s slab." },
      { q: "Do sump pumps actually make sense in Florida homes without basements?", a: "Yes — differently than up north. Here the sump sits in a basin serving yard and crawlspace drains, not a basement floor. With wet-season water tables around 40–60 inches down on many Volusia lots, active pumping is often the only way water leaves a flat property." },
      { q: "When is a sump pump a waste of money?", a: "When your lot has genuine fall from the problem area to a legal discharge point. Gravity is free and never loses power — if grading or a gravity French drain solves it, that’s what we’ll recommend instead." },
    ],
  },
  {
    id: "yard",
    slug: "yard-drainage",
    updated: "2026-07-11", // last real content edit — feeds sitemap <lastmod>
    title: "Yard Drainage & Grading",
    blurb:
      "Catch basins, channel drains and precision grading that move water off patios, lanais and low spots without eroding your landscape.",
    image: IMAGES.case3Before,
    features: ["Catch basins & channel drains", "Re-grading & swales", "Downspout tie-ins"],
    span: "tall",
    seoTitle: "Yard Drainage & Grading Central Florida | FloGuard",
    seoDescription:
      "Fix standing water in yards, lanais, and driveways with catch basins, channel drains, and re-grading. Engineered for Florida storms. Free assessments.",
    answerFirst:
      "Yard drainage combines surface collection (catch basins, channel drains), re-grading, and often French drains so water leaves patios and low spots within hours of a Florida storm instead of sitting for days.",
    longContent: [
      "Standing water kills grass, breeds mosquitoes, and softens soil against foundations. We map flow paths, install collection points at low spots, and route water to safe discharge — often the same sump or storm connection as your French drain system.",
      "Downspouts that dump next to the house are a common culprit; we tie them into the drainage network. Hardscape (driveways, pool decks) is redirected so it does not create new bowls.",
      "Work is planned to protect landscaping and restore finished grade so the fix is functional and presentable.",
    ],
    faqs: [
      { q: "Why does water stand in my Florida yard after rain?", a: "Flat lots, high water tables, poor grading, compacted soil, and downspouts dumping into low spots. Multiple causes usually stack — we diagnose on site." },
      { q: "Is re-grading enough without a French drain?", a: "Sometimes for mild surface pooling. Chronic high water table or foundation-side moisture usually needs subsurface collection plus discharge." },
      { q: "Can you fix a flooded lanai or patio?", a: "Yes — channel drains, catch basins, and proper slope away from the structure are common fixes, often tied into a larger drainage system." },
      { q: "How soon can I use the yard after install?", a: "Access returns quickly; turf establishment varies. We explain restoration timing during the assessment." },
    ],
  },
  {
    id: "maintenance",
    slug: "pump-maintenance",
    updated: "2026-07-11", // last real content edit — feeds sitemap <lastmod>
    title: "Pump Maintenance & Monitoring",
    blurb:
      "Seasonal service plans and smart monitoring that keep your system storm-ready year round — so it works the day you need it most.",
    image: IMAGES.case4Before,
    features: ["Scheduled inspections", "Pump testing & cleaning", "Storm-season readiness"],
    span: "wide",
    seoTitle: "Sump Pump Maintenance & Storm Readiness | FloGuard",
    seoDescription:
      "Seasonal sump pump maintenance, testing, cleaning, and monitoring for Central Florida. Stay ready for rainy season and hurricanes.",
    answerFirst:
      "Sump and French drain systems need periodic testing, basin cleaning, and battery checks. FloGuard maintenance plans verify the system before peak storm season so it works when groundwater rises.",
    longContent: [
      "Pumps fail silently if never tested. We check float switches, discharge lines, check valves, battery backup health, and sediment in basins — common issues in Florida’s sandy, root-prone soils.",
      "Annual service before May–October wet season is ideal. Monitoring options alert you if the pump runs excessively or power is lost.",
      "Whether FloGuard installed your system or you inherited one, we can inspect and bring it up to a storm-ready standard.",
    ],
    faqs: [
      { q: "How often should I service my sump pump?", a: "Homeowner monthly pour-test; professional inspection at least yearly, especially before hurricane season." },
      { q: "What does a maintenance visit include?", a: "Pump test, basin inspection/cleaning as needed, discharge check, battery status, and recommendations for repairs or upgrades." },
      { q: "Do you service systems you didn’t install?", a: "Yes. We assess condition and can repair, upgrade, or integrate into a better overall drainage plan." },
      { q: "When should I schedule storm-season prep?", a: "Late spring before peak rainy season is best; we can also prioritize urgent post-storm issues." },
    ],
  },
];

export const getService = (slug) => SERVICES.find((s) => s.slug === slug || s.id === slug);

export const PROCESS = [
  {
    step: "01",
    title: "Site Evaluation",
    body:
      "We walk the property, map low spots, water tables and runoff paths, and pinpoint exactly where water enters and pools.",
  },
  {
    step: "02",
    title: "Custom System Design",
    body:
      "No one-size-fits-all kits. We engineer trench layout, slopes, pipe routing, fabric and discharge for your specific yard.",
  },
  {
    step: "03",
    title: "Clean Installation",
    body:
      "Our crew digs, lines, backfills and restores — leaving an invisible system beneath a lawn that looks untouched.",
  },
  {
    step: "04",
    title: "Maintenance & Monitoring",
    body:
      "We test pumps, clear basins and keep the system storm-ready with optional monitoring and seasonal service plans.",
  },
];

// The technical water path: surface water -> gravel -> pipe -> sump -> discharge
export const FLOW_PATH = [
  { label: "Surface Water", desc: "Rain and runoff collect in problem areas around the home." },
  { label: "Gravel Trench", desc: "A trench with clean gravel and filter fabric intercepts water before it reaches the foundation." },
  { label: "Perforated Pipe", desc: "4\" perforated pipe in the trench captures water and carries it by gravity to the sump pit." },
  { label: "Sump Basin", desc: "Waterproof basin at the lowest point collects water. Automatic pump activates via float switch." },
  { label: "Safe Discharge", desc: "Pump pushes water far from the foundation (10–20+ ft) to a swale, storm drain, or approved location." },
];

// Detailed system explanation distributed across the site (Florida-specific)
export const SYSTEM_EXPLANATION = {
  intro: "A sump pump + French drain system is one of the most effective ways to protect a home from water damage caused by heavy Florida rain and high groundwater. It is especially useful in places like Daytona Beach and Volusia County.",
  whyMatters: "Florida has a high water table (often only 2–6 feet below the surface), flat terrain where gravity drainage alone often doesn’t work well, intense rainfall (2+ inches per hour during summer thunderstorms or tropical systems), and sandy soils that drain quickly but can shift or allow fine sediment to clog pipes.",
  benefits: "A properly installed French drain + sump pump system actively lowers the water table around your foundation and removes water before it can damage your home, crawl space, or slab.",
  parts: [
    {
      title: "1. French Drain (Perimeter Drain)",
      desc: "A trench is dug around the outside or inside of the foundation. It contains a perforated pipe (usually 4\"), clean gravel or crushed stone surrounding the pipe, and filter fabric wrapped around the gravel to keep sand and sediment out. Water flows into the gravel, then into the pipe, which slopes by gravity toward the sump pit.",
    },
    {
      title: "2. Sump Pump + Sump Pit",
      desc: "A waterproof basin (sump pit) is installed at the lowest point. A submersible pump sits inside. When water reaches a certain level, a float switch turns the pump on and pushes water out through a discharge pipe to a safe location away from the house (10–20+ feet to a swale, storm drain, or lower area). Many systems include a check valve and battery backup for power outages.",
    },
  ],
  howItWorks: [
    "Heavy rain soaks the ground around your house.",
    "Water tries to push against the foundation (hydrostatic pressure).",
    "The French drain intercepts the water in the gravel trench before it reaches the walls or slab.",
    "Water enters the perforated pipe and flows by gravity to the sump pit.",
    "Water level rises in the pit → float switch activates the pump.",
    "The pump turns on and forcefully pushes the water out the discharge pipe, far away from your foundation.",
    "Once the water level drops, the pump shuts off.",
  ],
  floridaSpecific: [
    "High water table — During the wet season (May–October), the sump pump actively removes water even when gravity alone can’t move it.",
    "Flat lots — Many homes in Daytona Beach and surrounding areas need a sump pump because there isn’t enough natural slope.",
    "Crawl spaces (very common in Florida) — Interior French drains are often installed under the crawl space floor and tied into the sump.",
    "Power outages — Hurricanes frequently knock out power. Battery backup is highly recommended.",
    "Sandy soil — Proper filter fabric is essential to prevent clogging.",
    "Discharge rules — Water must be directed to an approved location. Local stormwater rules apply.",
  ],
  protects: "Groundwater seepage, heavy rain soaking the soil, minor yard flooding near the house, musty smells and mold in crawl spaces.",
  doesNotProtect: "Major hurricane storm surge, river or street flooding above slab/crawl space, extremely prolonged rainfall that overwhelms pump capacity.",
  maintenance: [
    "Test the pump monthly (pour water into the pit).",
    "Check/replace battery backup every 2–3 years.",
    "Professional service once a year, especially before hurricane season.",
    "Keep the discharge area clear.",
    "Watch for roots or sediment buildup (common in Florida’s warm, wet environment).",
  ],
  bottomLine: "A French drain + sump pump system is like giving your house an active drainage system that fights back against Florida’s high water table and heavy rains. It won’t stop a direct hurricane flood, but it dramatically reduces the risk of foundation damage, crawl space flooding, and moisture problems that are very common in our area. Professional installation with proper sizing, filter fabric, check valves, and battery backup makes a big difference.",
};

export const CASE_STUDIES = [
  {
    id: "cs1",
    title: "Chronic Backyard Flooding",
    location: "Port Orange, FL",
    category: "Yard Drainage",
    before: IMAGES.case1Before,
    after: IMAGES.case1After,
    summary:
      "A low backyard held water for days after every storm. We installed catch basins, an exterior French drain (perforated pipe in gravel with filter fabric) and re-graded the turf. The system actively lowers the water table.",
    result: "Dry within hours of heavy rain — lawn fully restored.",
  },
  {
    id: "cs2",
    title: "Wet Crawlspace & Foundation Moisture",
    location: "Daytona Beach, FL",
    category: "Interior + Sump",
    before: IMAGES.case2Before,
    after: IMAGES.case2After,
    summary:
      "Standing water under the home threatened the foundation. An interior drain routed to a sealed sump basin with an automatic pump. A sump pump + French drain system is one of the most effective ways to protect homes here from high groundwater.",
    result: "Zero standing water through a full storm season.",
  },
  {
    id: "cs3",
    title: "Eroding Slope Behind Retaining Wall",
    location: "New Smyrna Beach, FL",
    category: "Exterior French Drain",
    before: IMAGES.case3Before,
    after: IMAGES.case3After,
    summary:
      "Runoff was undermining a retaining wall and washing out mulch beds. A hidden French drain (trench with perforated pipe in gravel + filter fabric) intercepts water uphill of the wall before it causes damage.",
    result: "Erosion stopped; planting beds thriving.",
  },
  {
    id: "cs4",
    title: "Flooded Lanai & Patio",
    location: "Sanford, FL",
    category: "Yard Drainage",
    before: IMAGES.case4Before,
    after: IMAGES.case4After,
    summary:
      "A screened lanai flooded during summer storms. Catch basins, channel drains, and a French drain + sump system carry water to a safe discharge point far from the foundation.",
    result: "Usable patio all summer, even in heavy rain.",
  },
];

export const CASE_FILTERS = ["All", "Yard Drainage", "Exterior French Drain", "Interior + Sump"];

export const TESTIMONIALS = [
  {
    quote:
      "After every storm our backyard was a swamp. FloGuard designed a drain system that actually solved it — no more standing water, and you can't even see the work.",
    name: "Marcus D.",
    location: "Port Orange, FL",
    rating: 5,
  },
  {
    quote:
      "Professional, on time, and they explained the whole French drain and sump plan in plain English. Our crawlspace has been dry ever since.",
    name: "Renee K.",
    location: "Daytona Beach, FL",
    rating: 5,
  },
  {
    quote:
      "We manage several rentals and FloGuard is our go-to for drainage. Reliable systems, clean installs, and they protect the foundation which protects our investment.",
    name: "Property Group",
    location: "Orlando Corridor",
    rating: 5,
  },
];

export const VALUES = [
  { title: "Engineered, not guessed", body: "Every system is designed for your soil, slope and water table." },
  { title: "Local & family-run", body: "Central Florida homeowners trust their neighbors, not a call center." },
  { title: "Invisible when done", body: "We restore your yard so the only thing you notice is that it's finally dry." },
  { title: "Built for Florida storms", body: "Systems sized for the real rainfall this coast throws at your home." },
];

export const ISSUE_OPTIONS = [
  "Flooded yard / standing water",
  "Wet basement or crawlspace",
  "Foundation moisture",
  "Soil erosion",
  "Flooded patio / lanai",
  "Not sure — need an assessment",
];

export const PROPERTY_TYPES = ["Single-family home", "Townhome", "Rental property", "Commercial", "Other"];

// ---- Conversational lead-scoping quiz (landing page) ----
export const QUIZ = [
  {
    id: "issues",
    type: "multi",
    q: "What's happening on your property?",
    sub: "Select everything that applies.",
    options: ISSUE_OPTIONS,
  },
  {
    id: "water_location",
    type: "multi",
    q: "Where does the water collect?",
    sub: "Select all the spots you're seeing water.",
    options: [
      "Backyard", "Front yard", "Side yard", "Driveway", "Patio or lanai",
      "Around the foundation", "Crawlspace / under the home", "Garage", "Near the AC unit",
    ],
  },
  {
    id: "water_duration",
    type: "single",
    q: "After it rains, how long does the water stick around?",
    sub: "This tells us how severe the drainage problem is.",
    options: ["Drains within an hour", "A few hours", "About a day", "Several days", "It never fully dries"],
  },
  {
    id: "frequency",
    type: "single",
    q: "How often does the flooding happen?",
    options: ["Only in heavy storms", "Every time it rains", "Seasonally (rainy season)", "It's constant"],
  },
  {
    id: "affected_size",
    type: "single",
    q: "Roughly how large is the problem area?",
    options: ["A small spot", "A section of the yard", "Most of the yard", "Multiple areas", "Not sure"],
  },
  {
    id: "existing_drainage",
    type: "multi",
    q: "Do you have any drainage in place now?",
    sub: "Select all that apply.",
    options: ["None", "Just gutters & downspouts", "An old French drain", "A sump pump", "A catch basin", "Not sure"],
  },
  {
    id: "damages",
    type: "multi",
    q: "Noticed any of these signs of damage?",
    sub: "Select all that apply.",
    options: [
      "Foundation cracks or moisture", "Mold or musty smell", "Dead grass or erosion",
      "Water inside the home", "Damaged patio or driveway", "None yet",
    ],
  },
  {
    id: "timeline",
    type: "single",
    q: "How soon do you want this solved?",
    options: ["ASAP — it's urgent", "Within the next month", "1–3 months", "Just researching"],
  },
  {
    id: "property_type",
    type: "single",
    q: "What type of property is it?",
    options: PROPERTY_TYPES,
  },
  {
    id: "location",
    type: "single",
    q: "Which area are you in?",
    options: [...SERVICE_AREAS, "Other / nearby"],
  },
  {
    id: "photos",
    type: "photos",
    q: "Show us the problem area",
    sub: "Optional — a few photos help us scope your project accurately before we arrive.",
  },
  {
    id: "contact",
    type: "contact",
    q: "Where should we send your free assessment?",
    sub: "A FloGuard specialist will reach out within 24 hours.",
  },
];

export const LANDING_FAQ = [
  { q: "Is the assessment really free?", a: "Yes. We come to your property, evaluate the water problem and give you a clear plan and quote at no cost and with no obligation." },
  { q: "How fast can you come out?", a: "We typically schedule assessments within 24 hours and prioritize urgent, active flooding situations." },
  { q: "Will my yard be torn up?", a: "No. We install beneath the surface and fully restore your landscaping — most systems are invisible once we're done." },
  { q: "Do you guarantee the work?", a: "Ask for the written warranty terms for your proposed drainage system, including what is covered, exclusions and any maintenance requirements." },
  { q: "What areas do you serve?", a: "All of Central Florida — from Daytona and Port Orange through Sanford, Orlando and the surrounding communities." },
];

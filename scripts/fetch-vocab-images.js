#!/usr/bin/env node
/**
 * Build-Time Vocabulary Visual Illustration & WebP Optimization Pipeline (v4.0)
 *
 * - Reads all 1,142 unique core vocabulary words from Odd Days (`day % 2 === 1`) in `data/curriculum.js`.
 * - Computes deterministic `vid = 'v_' + sha256(en.trim().toLowerCase()).slice(0, 8)`.
 * - Classifies concrete/scene-illustratable terms vs deeply abstract academic/grammar concepts.
 * - Sources open-license photos at build time (ZERO runtime hotlinking) via:
 *     0) Optional Pexels API (if PEXELS_API_KEY is present in env / .env / .env.local)
 *     1) Wikimedia Commons Action API (free, keyless, CC0 / PD / CC-BY / CC-BY-SA)
 *     2) Openverse API fallback (free, keyless, commercial/modification CC0 / PDM / BY / BY-SA)
 * - Optimizes photos with `sharp`: EXIF-aware rotate, cover crop (position: 'attention') to 480x320,
 *   strips all EXIF/metadata, encodes WebP (quality 74, effort 5, adaptive step-down if > 18.5 KB).
 * - Resumable & incremental: persists `data/vocab-images-manifest.json` periodically and skips valid WebPs.
 *
 * Usage:
 *   node scripts/fetch-vocab-images.js
 *   node scripts/fetch-vocab-images.js --stage=1-4 --concurrency=3
 *   node scripts/fetch-vocab-images.js --limit=50 --dry-run
 *   node scripts/fetch-vocab-images.js --reclassify
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const CURRICULUM_PATH = path.join(ROOT, 'data', 'curriculum.js');
const MANIFEST_PATH = path.join(ROOT, 'data', 'vocab-images-manifest.json');
const MEDIA_DIR = path.join(ROOT, 'media', 'vocab');
const VocabConcepts = require(path.join(ROOT, 'assets', 'vocab-concepts.js'));

const USER_AGENT = 'EnglishLearningApp/4.0 (educational offline PWA; https://github.com/Okazane/english-learning-app)';
const TARGET_W = 480;
const TARGET_H = 320;
const MAX_TARGET_BYTES = 18500;
const MIN_VALID_BYTES = 1200;

// ---------------------------------------------------------------------------
// 1. Optional .env loader (for PEXELS_API_KEY only — never logged)
// ---------------------------------------------------------------------------
function loadOptionalEnvKey(keyName) {
  if (process.env[keyName]) return process.env[keyName].trim();
  for (const envFile of ['.env', '.env.local']) {
    const full = path.join(ROOT, envFile);
    if (!fs.existsSync(full)) continue;
    const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && m[1] === keyName) {
        return m[2].replace(/^["']|["']$/g, '').trim();
      }
    }
  }
  return '';
}

const PEXELS_API_KEY = loadOptionalEnvKey('PEXELS_API_KEY');

// ---------------------------------------------------------------------------
// 2. CLI Argument Parsing
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const opts = {
    limit: Infinity,
    stages: null,
    concurrency: 3,
    force: false,
    dryRun: false,
    reclassify: false
  };
  for (const arg of argv) {
    if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice(8));
      if (Number.isFinite(n) && n > 0) opts.limit = Math.floor(n);
    } else if (arg.startsWith('--stage=')) {
      const raw = arg.slice(8);
      const set = new Set();
      for (const part of raw.split(',')) {
        const range = part.match(/^(\d+)-(\d+)$/);
        if (range) {
          for (let s = Number(range[1]); s <= Number(range[2]); s++) set.add(s);
        } else if (/^\d+$/.test(part.trim())) {
          set.add(Number(part.trim()));
        }
      }
      if (set.size) opts.stages = set;
    } else if (arg.startsWith('--concurrency=')) {
      const c = Number(arg.slice(14));
      if (Number.isFinite(c) && c >= 1) opts.concurrency = Math.min(6, Math.max(1, Math.floor(c)));
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--reclassify') {
      opts.reclassify = true;
    }
  }
  return opts;
}

// ---------------------------------------------------------------------------
// 3. Deterministic VID & Core Vocab Extraction (Odd Days Only -> 1,142 words)
// ---------------------------------------------------------------------------
function computeVid(en) {
  const key = String(en || '').trim().toLowerCase();
  return 'v_' + crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);
}

function loadCurriculumSafe() {
  delete require.cache[require.resolve(CURRICULUM_PATH)];
  return require(CURRICULUM_PATH);
}

function extractCoreVocab(curriculum) {
  const seen = new Set();
  const list = [];
  for (const d of curriculum.days || []) {
    if (d.day % 2 !== 1) continue;
    if (!Array.isArray(d.vocab)) continue;
    for (const v of d.vocab) {
      const key = String(v.en || '').trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push({
        vid: computeVid(v.en),
        key,
        en: String(v.en).trim(),
        pos: String(v.pos || '').trim(),
        ipa: String(v.ipa || '').trim(),
        vi: String(v.vi || '').trim(),
        example: String(v.example || '').trim(),
        day: d.day,
        stage: d.stage,
        cefr: d.cefr,
        dayTitle: d.title || '',
        dayTitleEn: d.titleEn || ''
      });
    }
  }
  return list;
}

// ---------------------------------------------------------------------------
// 4. Concrete vs Abstract Classification
//    - Stages 1–4: Keep >= 91% as photos; only pure function words & pure syntax
//      metalanguage become Semantic Concept Cards.
//    - Stages 5–6: Concrete, observable objects/scenes/places/professions/nature/
//      science/tech/aviation/medicine/architecture get real photos; deeply abstract
//      academic, philosophical, rhetorical, idiomatic, and grammar concepts get
//      clean editorial Semantic Concept Cards.
// ---------------------------------------------------------------------------
const STAGE1_4_CONCEPT_WORDS = new Set([
  // Pure function words, conjunctions, modals, adverbials
  'although', 'because', 'but', 'so', 'and', 'or', 'however', 'therefore',
  'moreover', 'otherwise', 'even though', 'if', 'unless', 'whether',
  'should', "shouldn't", 'have to', 'must', "don't have to", "mustn't",
  'used to', 'be used to', 'get used to',
  'at this time tomorrow', 'meanwhile', 'in progress',
  // Pure syntax abstractions in Stages 1–4
  'stative verb', 'bare infinitive', 'backshift', 'causative', 'quantifier',
  'independent clause', 'dependent clause', 'auxiliary verb', 'conjunction'
]);

// Explicit concrete / scene-illustratable B1+/B2 words in Stages 5–6
// (Every word in this set gets a crisp curated real photo; abstract Stage 5-6 terms become Concept Cards!)
const STAGE5_6_PHOTO_WORDS = new Set([
  // D61 Historical Events & Discoveries
  'expedition', 'civilization', 'manuscript', 'excavate', 'dynasty', 'chronicle',
  'pioneer', 'voyage', 'colonize', 'navigator', 'treaty', 'era',
  // D63 Biographical Milestones
  'memoir', 'biography', 'mentor', 'laureate', 'autobiography',
  // D65 Investigative Journalism & Mysteries
  'investigative', 'surveillance', 'forensic', 'interrogate', 'manhunt', 'whistleblower',
  // D69 Career & Life Decisions
  'crossroads', 'vocation',
  // D71 Economics & Finance
  'inflation', 'portfolio', 'mortgage', 'bankruptcy', 'asset', 'compound interest',
  // D73 Urban Living & Housing
  'congestion', 'tenant', 'landlord', 'lease', 'amenity', 'urbanization',
  'high-rise', 'ventilate', 'outskirts', 'pedestrian',
  // D75 Archaeology & Ancient Civilizations
  'artifact', 'inscription', 'tomb', 'pottery', 'hieroglyph', 'unearth',
  'relic', 'prehistoric', 'radiocarbon dating', 'metallurgy', 'submerge', 'ritualistic',
  // D77 Project Management
  'bottleneck', 'stakeholder', 'debrief', 'delegate',
  // D79 Workplace
  'burnout', 'productivity', 'benchmark',
  // D81 Architecture & World Heritage (100% visual!)
  'facade', 'citadel', 'edifice', 'archway', 'unesco-listed', 'symmetry',
  'pillar', 'courtyard', 'craftsmanship', 'colonial', 'dome', 'conservationist',
  // D83 Renewable Energy & Climate (100% visual!)
  'turbine', 'photovoltaic', 'geothermal', 'emission', 'decarbonize', 'grid',
  'fossil fuel', 'biodiversity', 'retrofitting', 'ecosystem',
  // D85 Law, Rights & Civic Duty
  'legislation', 'constitution', 'plaintiff', 'defendant', 'verdict', 'testimony', 'civic',
  // D87 Medical Breakthroughs & Nutrition
  'clinical trial', 'antibiotic', 'immune system', 'pathogen', 'metabolism',
  'symptom', 'vaccine', 'diagnostic', 'sedentary', 'nutrient',
  // D89 Global Sustainability
  'sustainability', 'circular economy', 'carbon-neutral', 'afforestation',
  'biodegradable', 'microplastics', 'desalination', 'agroecology', 'aquifer',
  'conservation', 'ecological',
  // D91 Space Exploration & Astronomy (100% visual!)
  'orbit', 'spacecraft', 'lunar', 'rover', 'observatory', 'exoplanet',
  'payload', 'cosmos', 'propulsion', 'telemetry', 'constellation', 'astrophysics',
  // D93 AI & Automation
  'algorithm', 'neural network', 'automation', 'dataset', 'autonomous vehicle',
  'simulation', 'compute', 'calibrate',
  // D95 Home Renovation & Logistics (100% visual!)
  'insulation', 'rewire', 'plumbing', 'contractor', 'blueprint', 'carpentry',
  'upholstery', 'freight', 'customs clearance', 'dispatch', 'partition', 'glaze',
  // D97 Media Literacy
  'editorial', 'fact-check', 'circulation',
  // D99 Future Society & Innovation
  'telemedicine', 'biotechnology', 'smart grid', 'hyperloop', 'nanotechnology',
  'cybersecurity', 'quantum computing', 'smart city', 'demographics', 'futurist',
  // D101 Diplomacy
  'envoy', 'truce', 'delegation', 'embargo', 'mediation',
  // D103 Public Policy & Governance
  'ballot', 'referendum', 'municipality', 'constituent',
  // D105 Mental Health & Work-Life Balance
  'sabbatical', 'mindfulness', 'recuperate', 'insomnia', 'tranquility',
  'decompress', 'solitude', 'counseling', 'serenity', 'rejuvenate',
  // D107 Performing Arts & Cinema (100% visual!)
  'cinematography', 'choreography', 'screenplay', 'audition', 'monologue',
  'rehearsal', 'ovation', 'soundtrack', 'ensemble', 'premiere', 'improvisation',
  // D109 Leadership
  'mentorship', 'visionary',
  // D111 Literature & Storytelling
  'folklore', 'anthology', 'fable', 'imagery',
  // D113 Aviation & Crisis Response (100% visual!)
  'turbulence', 'fuselage', 'cockpit', 'airspace', 'triage', 'beacon',
  'dispatcher', 'altitude', 'mayday', 'runway', 'blackout', 'containment',
  // D115 Contracts
  'signatory', 'subcontractor',
  // D117 Startups
  'incubator', 'crowdfunding', 'pitch', 'angel',
  // D119 Executive Communication
  'keynote', 'townhall', 'briefing', 'podium', 'memorandum', 'panelist',
  'symposium', 'toastmaster', 'colloquium',
  // D121 Scientific Research
  'specimen', 'apparatus', 'observation', 'placebo', 'control group',
  // D123 Macroeconomics
  'exchange rate', 'import duty', 'trade deficit', 'purchasing power',
  // D125 Sociology
  'census', 'life expectancy',
  // D127 Data Analytics
  'outlier', 'regression', 'median', 'predictive modeling',
  // D129 Academic Research
  'bibliography', 'archival', 'repository', 'citation',
  // D131 Biodiversity & Marine Ecosystems (100% visual!)
  'marine biology', 'coral bleaching', 'estuary', 'keystone species',
  'phytoplankton', 'overfishing', 'invasive species', 'salinity', 'biome',
  'symbiotic', 'trophic cascade', 'spawning ground',
  // D133 Global Supply Chains
  'supply chain', 'procurement', 'offshoring', 'warehousing', 'consignment',
  'intermodal', 'cold chain',
  // D135 Psychology & Cognitive Science
  'neuroplasticity', 'working memory', 'stimulus',
  // D137 Cybersecurity
  'encryption', 'ransomware', 'two-factor authentication', 'phishing',
  'data breach', 'cryptography', 'malware', 'firewall', 'biometric',
  // D139 Digital Transformation
  'digital transformation', 'cloud computing', 'digitization', 'bandwidth',
  'edge computing', 'virtualization', 'data migration',
  // D141 Higher Education
  'dissertation', 'curriculum', 'matriculation',
  // D145 International Relations
  'accord', 'sanction', 'bilateral', 'multilateral',
  // D147 Debate
  'rhetoric',
  // D149 Academic Essay
  'monograph',
  // D151 Corporate Finance
  'conglomerate',
  // D153 Epidemiology & Public Health
  'epidemiology', 'forensic inquiry',
  // D155 Marketing
  'consumerism',
  // D157 International Law
  'arbitration',
  // D159 Legal English
  'litigation', 'subpoena', 'consortium',
  // D161 Globalization & Idioms
  'the tip of the iceberg', 'cosmopolitan', 'diaspora',
  // D163 Biotechnology & Genetics
  'mutation', 'hereditary', 'therapeutic', 'bioethics', 'synthesize',
  // D165 Journalism
  'metropolitan sprawl', 'gold standard', 'op-ed',
  // D167 Reports & Harmony
  'geometric harmony', 'correspondence',
  // D171 World History & Geopolitics
  'geopolitics', 'imperialism', 'armistice', 'watershed', 'infectious agent',
  'environmental custodianship',
  // D173 Philosophy & Ethics of AI
  'op-ed column', 'media hype',
  // D177 Sustainable Urban Architecture
  'retrofit', 'zoning', 'biophilic', 'pedestrianize', 'sprawl',
  'infrastructure', 'gentrification', 'footprint', 'liveability',
  // D179 Global Citizenship
  'population profile', 'autodidact'
]);

function shouldFetchPhoto(item) {
  const key = item.key;
  if (item.stage <= 4) {
    return !STAGE1_4_CONCEPT_WORDS.has(key);
  }
  return STAGE5_6_PHOTO_WORDS.has(key);
}

// ---------------------------------------------------------------------------
// 5. Smart Context Disambiguation Queries (2–3 crisp keywords for Wikimedia AND search!)
//    Each value can be a string or [primaryQuery, fallbackQuery] so we NEVER fall back
//    to ambiguous raw words like "craft kit" (aircraft kit) or "hang out" (street sign).
// ---------------------------------------------------------------------------
const QUERY_OVERRIDES = {
  // Stage 1 (A1)
  'leisure activity': ['park picnic', 'outdoor picnic'],
  'craft kit': ['paper craft', 'handicraft supplies'],
  'harvest time': ['wheat harvest', 'rice harvest'],
  'paddy field': ['rice terraces', 'paddy field'],
  'hang out': ['friends cafe', 'coffee friends'],
  'peaceful': ['calm lake', 'sunrise lake'],
  'habitual action': ['morning coffee', 'breakfast coffee'],
  'origami': ['origami crane', 'paper origami'],
  'socialize': ['friends talking', 'cafe conversation'],
  'countryside': ['rural countryside', 'green valley'],
  'herding buffaloes': ['water buffalo', 'buffalo rice'],
  'loading rice': ['rice harvest', 'rice farmers'],
  'hospitable': ['tea ceremony', 'serving tea'],
  'vast': ['mountain valley', 'canyon landscape'],
  'picturesque': ['scenic village', 'alpine village'],
  'custom': ['Vietnamese festival', 'cultural festival'],
  'tradition': ['lantern festival', 'traditional festival'],
  'stilt house': ['stilt house', 'wooden stilt'],
  'typhoon': ['typhoon cyclone', 'hurricane storm'],
  'rescue worker': ['rescue firefighter', 'firefighter rescue'],
  'evacuate': ['flood rescue', 'rescue boat'],
  'interrupted action': ['vintage telephone', 'desk telephone'],
  'simultaneous action': ['cooking kitchen', 'family cooking'],
  'flood': ['street flood', 'flooded street'],
  'landslide': ['rock landslide', 'mudslide road'],
  'shelter': ['relief tent', 'camping tent'],
  'authority': ['city hall', 'courthouse building'],
  'emergency kit': ['first aid', 'medical kit'],
  'ethnic minority': ['Hmong embroidery', 'traditional textile'],
  'single-use plastic': ['plastic bottles', 'plastic waste'],
  'recycle': ['recycling bins', 'plastic recycling'],
  'carbon footprint': ['wind turbines', 'green forest'],
  'artificial intelligence': ['humanoid robot', 'AI robot'],
  'robotics': ['robotic arm', 'industrial robot'],
  'device': ['smartphone laptop', 'electronic devices'],
  'spontaneous decision': ['glowing lightbulb', 'light bulb'],
  'evidence': ['magnifying glass', 'detective magnifying'],
  'renewable energy': ['wind turbine', 'solar farm'],
  'solar panel': ['solar panels', 'photovoltaic panel'],
  'eco-friendly': ['bamboo forest', 'green seedling'],
  'volunteer': ['tree planting', 'community volunteers'],
  'breakthrough': ['science laboratory', 'microscope scientist'],
  'predict': ['weather radar', 'meteorology clouds'],
  'bargain': ['street market', 'Asian market'],
  'discount': ['sale sign', 'shopping store'],
  'convenience store': ['convenience store', 'mini market'],
  'telepathy': ['brain neurons', 'glowing brain'],
  'hologram': ['laser hologram', '3D projection'],
  'video conference': ['video call', 'laptop meeting'],
  'past participle': ['open textbook', 'English dictionary'],
  'duration': ['sand hourglass', 'hourglass timer'],
  'online shopping': ['cardboard parcel', 'laptop shopping'],
  'voucher': ['gift voucher', 'gift card'],
  'customer': ['coffee shop', 'cafe barista'],
  'complaint': ['office telephone', 'customer desk'],
  'delivery': ['delivery van', 'courier parcel'],
  'virtual reality': ['VR headset', 'virtual reality'],
  'customs and traditions': ['Tet festival', 'dragon dance'],
  'environmental protection': ['planting trees', 'forest conservation'],
  'science and technology': ['science lab', 'modern laboratory'],
  'natural disaster': ['volcano eruption', 'lightning storm'],
  'hobby': ['watercolor painting', 'painting canvas'],
  'sentence transformation': ['fountain pen', 'writing notebook'],
  'time expression': ['alarm clock', 'wall clock'],
  'schedule': ['planner calendar', 'desk calendar'],
  'experience': ['mountain hiker', 'mountain summit'],
  'intention': ['brass compass', 'travel compass'],
  'achievement': ['gold trophy', 'medal award'],
  'progress': ['spiral staircase', 'modern stairs'],
  'revision': ['student studying', 'library study'],
  'confident': ['university graduate', 'smiling student'],
  'adore': ['mother child', 'happy family'],
  'fancy': ['bakery pastry', 'chocolate cake'],
  'detest': ['garbage dump', 'trash bin'],
  'mind': ['chess board', 'chess game'],
  'leisure': ['hammock beach', 'park reading'],
  'addicted': ['smartphone screen', 'mobile phone'],
  'hooked': ['video gaming', 'gaming headphones'],
  "can't stand": ['traffic jam', 'highway congestion'],
  'surf the net': ['laptop internet', 'working laptop'],
  'do diy': ['carpentry tools', 'woodworking bench'],
  'knit': ['knitting yarn', 'wool knitting'],
  'keen on': ['photographer camera', 'camera lens'],
  'fond of': ['golden retriever', 'cute puppy'],
  'crazy about': ['football stadium', 'soccer fans'],
  'convenient': ['metro station', 'subway train'],
  'spacious': ['modern living', 'bright interior'],
  'crowded': ['Shibuya crossing', 'crowded street'],
  'affordable': ['farmers market', 'fresh vegetables'],
  'noisy': ['city traffic', 'construction site'],
  'generous': ['sharing meal', 'family dinner'],
  'hard-working': ['woodworker workshop', 'artisan crafting'],
  'urban': ['city skyline', 'urban skyscrapers'],
  'rural': ['rural village', 'farm road'],
  'polluted': ['factory smoke', 'air smog'],
  'cost of living': ['grocery basket', 'supermarket aisle'],
  'modern': ['glass skyscraper', 'modern architecture'],
  'ancient': ['ancient ruins', 'Parthenon Athens'],
  'fluent': ['conference speaker', 'stage microphone'],

  // Stage 2 (A2)
  'incense': ['incense sticks', 'burning incense'],
  'ritual': ['tea ceremony', 'temple ritual'],
  'respect': ['Japanese bow', 'temple greeting'],
  'ancestor': ['Asian pagoda', 'ancestral temple'],
  'worship': ['Buddhist temple', 'pagoda candles'],
  'offering': ['temple offering', 'fruit altar'],
  'altar': ['temple altar', 'incense altar'],
  'reunion': ['family dinner', 'festive banquet'],
  'ceremony': ['traditional ceremony', 'festival drums'],
  'lantern': ['Hoi An lanterns', 'silk lanterns'],
  'uniqueness': ['red tulip', 'single flower'],
  'musical instrument': ['acoustic guitar', 'classical violin'],
  'continent': ['Earth globe', 'planet Earth'],
  'archipelago': ['Ha Long Bay', 'tropical islands'],
  'communicate': ['people talking', 'cafe chat'],
  'interact': ['students teamwork', 'office collaboration'],
  'invitation': ['wax envelope', 'formal letter'],
  'participate': ['marathon runners', 'running race'],
  'gather': ['campfire friends', 'outdoor gathering'],
  'festival': ['lantern festival', 'street festival'],
  'souvenir': ['handicraft market', 'ceramic souvenirs'],
  'confirmation': ['boarding pass', 'passport ticket'],
  'intonation': ['studio microphone', 'recording mic'],
  'frequency': ['wall calendar', 'monthly calendar'],
  'distance': ['desert highway', 'straight road'],
  'festival-goer': ['music festival', 'concert crowd'],
  'parade': ['street parade', 'carnival parade'],
  'fireworks': ['night fireworks', 'colorful fireworks'],
  'comparison': ['balance scale', 'brass scales'],
  'superlative': ['winner trophy', 'gold medal'],
  'comparative': ['skyscrapers skyline', 'city towers'],
  'article': ['morning newspaper', 'newspapers stack'],
  'question tag': ['open notebook', 'chalkboard writing'],
  'preference': ['coffee tea', 'espresso cup'],
  'passion': ['violinist concert', 'playing violin'],
  'suburb': ['suburban houses', 'residential neighborhood'],
  'metropolis': ['night skyline', 'metropolis skyscrapers'],
  'destination': ['tropical beach', 'island paradise'],
  'enthusiastic': ['cheering crowd', 'celebration hands'],
  'accurate': ['archery target', 'bullseye arrow'],
  'milestone': ['stone milestone', 'road marker'],
  'obligation': ['stop sign', 'traffic sign'],
  'prohibition': ['no entry', 'prohibition sign'],
  'necessity': ['glass water', 'fresh bread'],
  'regulation': ['traffic light', 'crosswalk city'],
  'permission': ['passport stamp', 'airport gate'],
  'helmet': ['bicycle helmet', 'cycling helmet'],
  'seatbelt': ['car seatbelt', 'seat belt'],
  'advice': ['teacher student', 'mentoring desk'],
  'happen': ['dominoes falling', 'domino chain'],
  'promise': ['handshake agreement', 'two hands'],
  'pass': ['happy graduate', 'graduation diploma'],
  'condition': ['storm clouds', 'sunny sky'],
  'consequence': ['melting glacier', 'arctic glacier'],
  'pollute': ['factory smokestacks', 'industrial smoke'],
  'protect': ['wildlife ranger', 'nature reserve'],
  'apologize': ['flower bouquet', 'roses bouquet'],
  'forgive': ['friends hugging', 'sunset park'],
  'succeed': ['mountain summit', 'climber peak'],
  'warning': ['warning sign', 'caution sign'],
  'opportunity': ['open door', 'sunlight doorway'],
  'imagine': ['telescope stars', 'stargazing night'],
  'lottery': ['lottery balls', 'bingo balls'],
  'billionaire': ['private jet', 'luxury yacht'],
  'travel': ['vintage suitcase', 'travel passport'],
  'million': ['gold coins', 'banknotes stack'],
  'hypothetical': ['chess pieces', 'wooden chess'],
  'unreal': ['aurora borealis', 'Milky Way'],
  'yacht': ['sailing yacht', 'white yacht'],
  'mansion': ['historic mansion', 'chateau palace'],
  'charity': ['food donation', 'charity volunteers'],
  'astronaut': ['NASA astronaut', 'spacewalk astronaut'],
  'superpower': ['lightning bolt', 'thunderstorm sky'],
  'quit': ['empty desk', 'cardboard box'],
  'in your shoes': ['leather shoes', 'walking shoes'],
  'complex sentence': ['calligraphy book', 'open book'],
  'compound sentence': ['jigsaw puzzle', 'puzzle pieces'],
  'modal verb': ['classroom blackboard', 'school chalkboard'],
  'conditional clause': ['forest trail', 'hiking path'],
  'main clause': ['stone bridge', 'bridge arch'],
  'contrast': ['sunset night', 'dawn twilight'],
  'reason': ['magnifying glass', 'reading glasses'],
  'result': ['checkered flag', 'finish line'],
  'requirement': ['clipboard checklist', 'pen checklist'],
  'alternative': ['road signpost', 'direction sign'],
  'mastery': ['pottery wheel', 'clay potter'],
  'accuracy': ['vernier caliper', 'measuring tool'],

  // Stage 3 (A2+)
  'manufacture': ['car factory', 'assembly line'],
  'export': ['container ship', 'cargo port'],
  'import': ['shipping containers', 'port cranes'],
  'construct': ['tower crane', 'building construction'],
  'preserve': ['museum display', 'artifact glass'],
  'restore': ['art restoration', 'painting conservator'],
  'invent': ['filament lightbulb', 'vintage bulb'],
  'discover': ['space telescope', 'observatory night'],
  'celebrate': ['sparklers night', 'party confetti'],
  'decorate': ['fairy lights', 'holiday lights'],
  'cultivate': ['terraced farm', 'farmer crops'],
  'award': ['award medal', 'golden cup'],
  'heritage': ['Hoi An', 'ancient temple'],
  'monument': ['Arc de Triomphe', 'stone monument'],
  'announce': ['press podium', 'news microphone'],
  'postpone': ['departure board', 'airport terminal'],
  'deliver': ['delivery truck', 'postal van'],
  'install': ['rooftop solar', 'technician solar'],
  'approve': ['rubber stamp', 'signed document'],
  'organize': ['tidy desk', 'organized notebooks'],
  'publish': ['printing press', 'printed books'],
  'submit': ['red mailbox', 'letter postbox'],
  'fine': ['parking meter', 'traffic police'],
  'upgrade': ['computer motherboard', 'circuit hardware'],
  'complete': ['jigsaw puzzle', 'finished puzzle'],
  'store': ['warehouse shelves', 'storage boxes'],
  'replace': ['changing tire', 'car mechanic'],
  'ban': ['no smoking', 'prohibited sign'],
  'report': ['news reporter', 'broadcast camera'],
  'statement': ['fountain pen', 'official document'],
  'mention': ['colleagues talking', 'office chat'],
  'explain': ['teacher whiteboard', 'classroom lesson'],
  'inform': ['information sign', 'train station'],
  'reply': ['typing smartphone', 'text message'],
  'complain': ['phone call', 'office phone'],
  'admit': ['museum entrance', 'ticket gate'],
  'quotation marks': ['open novel', 'book pages'],
  'previous': ['vintage clock', 'antique calendar'],
  'following': ['sand footprints', 'beach footsteps'],
  'scholarship': ['university library', 'campus books'],
  'conference': ['conference hall', 'business summit'],
  'inquire': ['city map', 'tourist map'],
  'wonder': ['starry galaxy', 'night stars'],
  'interview': ['job interview', 'office meeting'],
  'candidate': ['office waiting', 'business resume'],
  'curious': ['curious cat', 'cat portrait'],
  'questionnaire': ['survey clipboard', 'writing form'],
  'survey': ['land surveyor', 'theodolite tripod'],
  'word order': ['scrabble tiles', 'letter tiles'],
  'abroad': ['airport terminal', 'international flight'],
  'tuition fee': ['university campus', 'college building'],
  'accommodation': ['hotel bedroom', 'cozy room'],
  'deadline': ['desk clock', 'hourglass sand'],
  'passive voice': ['vintage typewriter', 'classic typewriter'],
  'active voice': ['track sprinter', 'running athlete'],
  'reported speech': ['journalist notepad', 'press interview'],
  'direct speech': ['podcast microphone', 'radio studio'],
  'agent': ['travel office', 'desk consultation'],
  'broadcast': ['radio studio', 'broadcast microphone'],
  'translate': ['bilingual dictionary', 'open dictionary'],
  'renovate': ['house scaffolding', 'home renovation'],
  'confirm': ['clipboard check', 'inspection check'],
  'remind': ['sticky notes', 'desk notes'],
  'anniversary': ['birthday cake', 'lit candles'],
  'exhibition': ['art gallery', 'museum exhibition'],
  'sanctuary': ['bird sanctuary', 'wetlands wildlife'],
  'archaeologist': ['archaeological dig', 'excavation ruins'],
  'attend': ['lecture hall', 'university students'],
  'sunbathe': ['sunny beach', 'beach umbrellas'],
  'commute': ['commuter train', 'subway platform'],
  'autonomous': ['autonomous car', 'self-driving car'],
  'high-speed': ['Shinkansen train', 'bullet train'],
  'present': ['business presentation', 'projector meeting'],
  'rehearse': ['orchestra rehearsal', 'stage theater'],
  'depart': ['airplane gate', 'airport runway'],
  'relocate': ['moving boxes', 'moving truck'],
  'stroll': ['autumn park', 'walking park'],
  'itinerary': ['travel map', 'map compass'],
  'probability': ['playing dice', 'colorful dice'],
  'deduction': ['chess game', 'magnifying lens'],
  'certain': ['blue sky', 'clear horizon'],
  'uncertain': ['foggy forest', 'misty path'],
  'possibility': ['sunrise horizon', 'dawn sky'],
  'alien': ['nebula Hubble', 'deep space'],
  'habitable': ['green valley', 'river oasis'],
  'mars': ['planet Mars', 'Mars surface'],
  'gravity': ['space station', 'astronaut floating'],
  'clue': ['beach footprints', 'magnifying glass'],
  'exhausted': ['marathon runner', 'tired athlete'],
  'joking': ['friends laughing', 'happy laughter'],
  'delay': ['airport lounge', 'flight board'],
  'doubt': ['foggy road', 'forest fork'],
  'accustomed': ['bicycle commuter', 'morning coffee'],
  'adapt': ['green chameleon', 'chameleon lizard'],
  'childhood': ['flying kite', 'children park'],
  'barefoot': ['barefoot beach', 'wet sand'],
  'oil lamp': ['kerosene lamp', 'oil lantern'],
  'spicy': ['chili peppers', 'red chilies'],
  'left-hand drive': ['steering wheel', 'car dashboard'],
  'rush hour': ['traffic headlights', 'city congestion'],
  'independent': ['solo hiker', 'mountain ridge'],
  'transform': ['monarch butterfly', 'butterfly flower'],
  'nostalgia': ['vintage camera', 'film camera'],

  // Stage 4 (B1)
  'look after': ['parent child', 'family park'],
  'look for': ['binoculars view', 'looking binoculars'],
  'look up': ['English dictionary', 'reading dictionary'],
  'look forward to': ['airplane window', 'airport sunrise'],
  'give up': ['running track', 'stadium track'],
  'turn on / turn off': ['light switch', 'wall switch'],
  'turn up / turn down': ['volume knob', 'audio amplifier'],
  'put off': ['desk calendar', 'wall clock'],
  'put on': ['winter coat', 'wool scarf'],
  'take off': ['airplane takeoff', 'jet runway'],
  'run out of': ['fuel gauge', 'car dashboard'],
  'get on with': ['coworkers office', 'team desk'],
  'find out': ['laboratory microscope', 'science research'],
  'set up': ['camping tent', 'pitching tent'],
  'phrasal verb': ['study flashcards', 'index cards'],
  'particle': ['sunbeam dust', 'light bokeh'],
  'carry on': ['mountain hikers', 'hiking trail'],
  'break down': ['car engine', 'roadside breakdown'],
  'bring up': ['family bicycle', 'parents child'],
  'call off': ['rainy stadium', 'heavy rain'],
  'grow up': ['green seedling', 'plant sprout'],
  'keep up with': ['bicycle race', 'cycling peloton'],
  'habit': ['morning jogger', 'park running'],
  'routine': ['coffee journal', 'morning desk'],
  'get along with': ['park friends', 'happy friends'],
  'forecast': ['weather satellite', 'storm clouds'],
  'appointment': ['doctor clinic', 'desk planner'],
  'perseverance': ['rock climbing', 'cliff climber'],
  'gerund': ['grammar notebook', 'writing pen'],
  'infinitive': ['dictionary book', 'study desk'],
  'avoid': ['rain puddle', 'wet street'],
  'suggest': ['architect blueprint', 'team table'],
  'consider': ['chess player', 'thinking chess'],
  'deny': ['iron padlock', 'closed gate'],
  'intend': ['dartboard target', 'dart arrow'],
  'decide': ['trail signpost', 'mountain sign'],
  'refuse': ['stop hand', 'red stop'],
  'manage': ['kanban board', 'office whiteboard'],
  'afford': ['piggy bank', 'saving coins'],
  'pretend': ['Venetian mask', 'theater mask'],
  'hesitate': ['cliff edge', 'mountain cliff'],
  'regret': ['rain window', 'raindrops glass'],
  'countable': ['red apples', 'apple basket'],
  'uncountable': ['pouring water', 'water glass'],
  'a few': ['three oranges', 'fresh oranges'],
  'few': ['desert cactus', 'sand dunes'],
  'a little': ['honey spoon', 'tea honey'],
  'little': ['water droplet', 'dew leaf'],
  'plenty of': ['fruit market', 'abundant fruits'],
  'luggage': ['airport suitcases', 'travel luggage'],
  'furniture': ['wooden sofa', 'living room'],
  'information': ['library shelves', 'books archive'],
  'equipment': ['camera gear', 'camera lenses'],
  'traffic': ['highway traffic', 'multi-lane highway'],
  'ingredient': ['cooking spices', 'fresh herbs'],
  'preposition': ['wooden blocks', 'stacked blocks'],
  'exclamation': ['exclamation sign', 'yellow warning'],
  'magnificent': ['Swiss Alps', 'snow mountain'],
  'breathtaking': ['Grand Canyon', 'canyon sunset'],
  'delicious': ['Vietnamese pho', 'noodle soup'],
  'awful': ['dark storm', 'thunderstorm clouds'],
  'gracefully': ['ballet dancer', 'ballet leap'],
  'midnight': ['midnight clock', 'starry sky'],
  'dawn': ['golden sunrise', 'ocean dawn'],
  'century': ['Gothic cathedral', 'clock tower'],
  'spectacular': ['Northern Lights', 'aurora sky'],
  'intersection': ['city intersection', 'street crosswalk'],
  'floor': ['parquet floor', 'wooden floor'],
  'neighborhood': ['residential street', 'quiet houses'],
  'mechanic': ['auto mechanic', 'car repair'],
  'plumber': ['pipe wrench', 'plumbing pipes'],
  'electrician': ['electrical panel', 'wiring panel'],
  'optician': ['eyeglasses shop', 'optical glasses'],
  'tailor': ['sewing machine', 'tailor fabric'],
  'hairdresser': ['hair salon', 'cutting hair'],
  'persuade': ['boardroom meeting', 'office discussion'],
  'force': ['ocean wave', 'crashing waves'],
  'allow': ['green light', 'traffic green'],
  'service': ['auto garage', 'car workshop'],
  'redecorate': ['paint roller', 'painting wall'],
  'repair': ['watchmaker tools', 'clock gears'],
  'dry-clean': ['hanging suits', 'garment rack'],
  'graduation': ['graduation caps', 'university graduation'],
  'proficiency': ['grand piano', 'playing piano'],
  'comprehensive': ['library hall', 'reading room'],
  'fluency': ['summit conference', 'diplomatic hall'],
  'structure': ['Eiffel Tower', 'steel bridge'],
  'context': ['world atlas', 'antique globe'],
  'dedication': ['track athlete', 'morning runner'],
  'accomplish': ['mountain peak', 'summit climber'],
  'bilingual': ['bilingual sign', 'street sign'],
  'determination': ['finish line', 'runner race'],
  'overcome': ['hurdles track', 'track hurdle'],
  'competent': ['airline pilot', 'flight cockpit'],
  'enrich': ['art museum', 'library books'],
  'improvement': ['garden shoots', 'young plant'],
  'persistent': ['canyon river', 'water canyon'],
  'journey': ['mountain railway', 'scenic train'],

  // Stages 5–6 (Concrete & Scene-Illustratable B1+/B2 — 2–3 crisp keywords each!)
  'expedition': ['polar expedition', 'Antarctica tent'],
  'civilization': ['Machu Picchu', 'ancient ruins'],
  'manuscript': ['illuminated manuscript', 'medieval parchment'],
  'excavate': ['archaeological excavation', 'digging ruins'],
  'dynasty': ['Hue Imperial', 'Forbidden City'],
  'chronicle': ['antique books', 'leather books'],
  'pioneer': ['covered wagon', 'frontier trail'],
  'voyage': ['sailing ship', 'tall ship'],
  'colonize': ['historic galleon', 'sailing harbor'],
  'navigator': ['brass sextant', 'nautical compass'],
  'treaty': ['treaty signing', 'diplomatic hall'],
  'era': ['Roman Colosseum', 'ancient Rome'],
  'memoir': ['vintage diary', 'journal pen'],
  'biography': ['library bookshelf', 'hardcover books'],
  'mentor': ['professor student', 'library mentoring'],
  'laureate': ['Nobel medal', 'award podium'],
  'autobiography': ['typewriter desk', 'writing desk'],
  'investigative': ['press camera', 'journalist notebook'],
  'surveillance': ['CCTV camera', 'security camera'],
  'forensic': ['forensic lab', 'laboratory tubes'],
  'interrogate': ['spotlight room', 'dark desk'],
  'manhunt': ['police helicopter', 'helicopter night'],
  'whistleblower': ['press microphones', 'news podium'],
  'crossroads': ['road intersection', 'rural crossroads'],
  'vocation': ['artisan potter', 'craft workshop'],
  'inflation': ['shopping cart', 'supermarket shelves'],
  'portfolio': ['stock chart', 'trading monitor'],
  'mortgage': ['house keys', 'real estate'],
  'bankruptcy': ['closed shop', 'empty storefront'],
  'asset': ['gold bars', 'financial district'],
  'compound interest': ['coin stacks', 'stacked coins'],
  'congestion': ['traffic jam', 'city highway'],
  'tenant': ['apartment balconies', 'residential building'],
  'landlord': ['brass keys', 'door lock'],
  'lease': ['signing contract', 'rental keys'],
  'amenity': ['courtyard pool', 'residential park'],
  'urbanization': ['city cranes', 'expanding skyline'],
  'high-rise': ['high-rise towers', 'residential skyscrapers'],
  'ventilate': ['open window', 'bright curtains'],
  'outskirts': ['town hills', 'suburban edge'],
  'pedestrian': ['pedestrian crosswalk', 'city pedestrians'],
  'artifact': ['museum pottery', 'ancient artifact'],
  'inscription': ['stone inscription', 'carved stone'],
  'tomb': ['Egyptian pyramids', 'ancient tomb'],
  'pottery': ['terracotta pottery', 'clay vessels'],
  'hieroglyph': ['Egyptian hieroglyphs', 'Karnak temple'],
  'unearth': ['archaeology excavation', 'ruins pottery'],
  'relic': ['medieval relic', 'gold museum'],
  'prehistoric': ['Stonehenge', 'megalithic stones'],
  'radiocarbon dating': ['mass spectrometer', 'chemistry lab'],
  'metallurgy': ['molten steel', 'steel foundry'],
  'submerge': ['underwater ruins', 'sunken ship'],
  'ritualistic': ['temple carvings', 'stone altar'],
  'bottleneck': ['highway merge', 'busy motorway'],
  'stakeholder': ['boardroom meeting', 'conference table'],
  'debrief': ['whiteboard meeting', 'team sticky'],
  'delegate': ['office teamwork', 'project meeting'],
  'burnout': ['night desk', 'desk lamp'],
  'productivity': ['clean workspace', 'modern desk'],
  'benchmark': ['measuring ruler', 'architect scale'],
  'facade': ['building facade', 'classical architecture'],
  'citadel': ['Thang Long', 'stone fortress'],
  'edifice': ['neoclassical building', 'marble columns'],
  'archway': ['stone archway', 'historic arch'],
  'unesco-listed': ['Angkor Wat', 'world heritage'],
  'symmetry': ['Taj Mahal', 'reflection pool'],
  'pillar': ['Greek columns', 'marble pillars'],
  'courtyard': ['garden courtyard', 'palace courtyard'],
  'craftsmanship': ['wood carving', 'woodworking chisel'],
  'colonial': ['colonial balcony', 'historic shutters'],
  'dome': ['cathedral dome', 'Florence Duomo'],
  'conservationist': ['stone restoration', 'heritage conservation'],
  'turbine': ['wind turbines', 'offshore wind'],
  'photovoltaic': ['solar farm', 'photovoltaic array'],
  'geothermal': ['geothermal plant', 'Iceland geothermal'],
  'emission': ['smokestacks exhaust', 'cooling towers'],
  'decarbonize': ['electric charging', 'EV charger'],
  'grid': ['transmission towers', 'power lines'],
  'fossil fuel': ['oil refinery', 'offshore rig'],
  'biodiversity': ['tropical rainforest', 'rainforest canopy'],
  'retrofitting': ['building renovation', 'solar installation'],
  'ecosystem': ['forest wetland', 'river forest'],
  'legislation': ['parliament chamber', 'assembly hall'],
  'constitution': ['historic hall', 'parchment archive'],
  'plaintiff': ['courtroom benches', 'courtroom wood'],
  'defendant': ['courthouse pillars', 'justice statue'],
  'verdict': ['judge gavel', 'wooden gavel'],
  'testimony': ['courtroom microphone', 'witness stand'],
  'civic': ['city square', 'municipal hall'],
  'clinical trial': ['medical pipette', 'clinical lab'],
  'antibiotic': ['medicine capsules', 'pharmacy pills'],
  'immune system': ['blood cells', 'microscope cells'],
  'pathogen': ['petri dish', 'microbiology lab'],
  'metabolism': ['healthy vegetables', 'running shoes'],
  'symptom': ['medical stethoscope', 'clinical thermometer'],
  'vaccine': ['vaccine vial', 'medical syringe'],
  'diagnostic': ['MRI scanner', 'hospital radiology'],
  'sedentary': ['office chair', 'computer monitor'],
  'nutrient': ['fresh fruits', 'vegetables bowl'],
  'sustainability': ['vertical garden', 'green building'],
  'circular economy': ['recycling plant', 'sorted glass'],
  'carbon-neutral': ['wind forest', 'green turbine'],
  'afforestation': ['pine saplings', 'reforestation trees'],
  'biodegradable': ['garden compost', 'rich soil'],
  'microplastics': ['beach plastic', 'ocean debris'],
  'desalination': ['desalination plant', 'water treatment'],
  'agroecology': ['organic farm', 'vegetable terraces'],
  'aquifer': ['clear spring', 'limestone spring'],
  'conservation': ['national park', 'mountain lake'],
  'ecological': ['coral reef', 'forest stream'],
  'orbit': ['Space Station', 'Earth orbit'],
  'spacecraft': ['space shuttle', 'rocket launch'],
  'lunar': ['full moon', 'moon craters'],
  'rover': ['Mars rover', 'Curiosity rover'],
  'observatory': ['astronomy observatory', 'observatory dome'],
  'exoplanet': ['exoplanet artist', 'Kepler planet'],
  'payload': ['rocket launchpad', 'Falcon rocket'],
  'cosmos': ['Milky Way', 'space nebula'],
  'propulsion': ['rocket engine', 'rocket flame'],
  'telemetry': ['mission control', 'NASA control'],
  'constellation': ['Orion stars', 'starry night'],
  'astrophysics': ['radio telescope', 'ALMA telescope'],
  'algorithm': ['source code', 'computer code'],
  'neural network': ['fiber optic', 'server rack'],
  'automation': ['factory robots', 'robotic assembly'],
  'dataset': ['data center', 'server racks'],
  'autonomous vehicle': ['Waymo car', 'lidar car'],
  'simulation': ['flight simulator', 'cockpit simulator'],
  'compute': ['supercomputer', 'server cluster'],
  'calibrate': ['oscilloscope lab', 'electronics engineer'],
  'insulation': ['wall insulation', 'thermal fiberglass'],
  'rewire': ['electrical wiring', 'junction cables'],
  'plumbing': ['copper pipes', 'plumbing valves'],
  'contractor': ['hard hat', 'construction engineer'],
  'blueprint': ['architectural blueprint', 'technical drawing'],
  'carpentry': ['wood shavings', 'carpenter workbench'],
  'upholstery': ['velvet armchair', 'sofa upholstery'],
  'freight': ['freight train', 'cargo train'],
  'customs clearance': ['container terminal', 'shipping cranes'],
  'dispatch': ['warehouse forklift', 'cargo loading'],
  'partition': ['office cubicle', 'room divider'],
  'glaze': ['glass facade', 'window construction'],
  'editorial': ['newspaper press', 'printing room'],
  'fact-check': ['newspaper laptop', 'research desk'],
  'circulation': ['newsstand magazines', 'street newsstand'],
  'telemedicine': ['doctor laptop', 'medical consultation'],
  'biotechnology': ['biotech lab', 'DNA laboratory'],
  'smart grid': ['electrical substation', 'power substation'],
  'hyperloop': ['maglev train', 'Shanghai maglev'],
  'nanotechnology': ['silicon wafer', 'microchip cleanroom'],
  'cybersecurity': ['server room', 'network cables'],
  'quantum computing': ['quantum computer', 'IBM quantum'],
  'smart city': ['Singapore skyline', 'Gardens Bay'],
  'demographics': ['city plaza', 'aerial crowd'],
  'futurist': ['futuristic museum', 'modern glass'],
  'envoy': ['United Nations', 'UN assembly'],
  'truce': ['white dove', 'peace dove'],
  'delegation': ['summit flags', 'international flags'],
  'embargo': ['cargo ships', 'anchored ships'],
  'mediation': ['conference room', 'round table'],
  'ballot': ['ballot box', 'voting box'],
  'referendum': ['voting booth', 'polling station'],
  'municipality': ['European city hall', 'town hall'],
  'constituent': ['town meeting', 'public auditorium'],
  'sabbatical': ['lake cabin', 'wooden dock'],
  'mindfulness': ['meditation lake', 'yoga sunrise'],
  'recuperate': ['warm tea', 'cozy window'],
  'insomnia': ['bedside clock', 'night bedroom'],
  'tranquility': ['mirror lake', 'misty lake'],
  'decompress': ['forest path', 'sunlit woods'],
  'solitude': ['wooden pier', 'quiet lake'],
  'counseling': ['cozy armchairs', 'calm office'],
  'serenity': ['zen garden', 'Kyoto bamboo'],
  'rejuvenate': ['hot spring', 'forest waterfall'],
  'cinematography': ['cinema camera', 'film camera'],
  'choreography': ['stage dancers', 'contemporary dance'],
  'screenplay': ['film clapperboard', 'movie clapper'],
  'audition': ['theater stage', 'stage spotlight'],
  'monologue': ['actor stage', 'theater spotlight'],
  'rehearsal': ['symphony orchestra', 'concert rehearsal'],
  'ovation': ['concert hall', 'opera theater'],
  'soundtrack': ['mixing console', 'audio studio'],
  'ensemble': ['string quartet', 'chamber orchestra'],
  'premiere': ['cinema marquee', 'historic theater'],
  'improvisation': ['jazz saxophone', 'jazz club'],
  'mentorship': ['workshop teacher', 'engineering mentor'],
  'visionary': ['observation tower', 'skyline sunset'],
  'folklore': ['water puppetry', 'traditional puppets'],
  'anthology': ['classic books', 'vintage books'],
  'fable': ['red fox', 'autumn forest'],
  'imagery': ['sunset clouds', 'ocean sunset'],
  'turbulence': ['airplane wing', 'storm clouds'],
  'fuselage': ['airliner hangar', 'aircraft fuselage'],
  'cockpit': ['aircraft cockpit', 'flight deck'],
  'airspace': ['control tower', 'airport tower'],
  'triage': ['hospital ambulance', 'emergency ambulance'],
  'beacon': ['coastal lighthouse', 'lighthouse light'],
  'dispatcher': ['radar screen', 'air traffic'],
  'altitude': ['above clouds', 'airplane window'],
  'mayday': ['rescue helicopter', 'coast guard'],
  'runway': ['airport runway', 'runway lights'],
  'blackout': ['glowing candle', 'candle dark'],
  'containment': ['wildfire firefighter', 'fire truck'],
  'signatory': ['signing pen', 'contract signing'],
  'subcontractor': ['steel beams', 'construction crew'],
  'incubator': ['coworking office', 'startup desks'],
  'crowdfunding': ['startup brainstorming', 'team whiteboard'],
  'pitch': ['auditorium speaker', 'stage slides'],
  'angel': ['business handshake', 'startup meeting'],
  'keynote': ['keynote stage', 'conference speaker'],
  'townhall': ['public auditorium', 'hall meeting'],
  'briefing': ['press briefing', 'podium flags'],
  'podium': ['wooden podium', 'speaker lectern'],
  'memorandum': ['office memo', 'typewriter paper'],
  'panelist': ['panel discussion', 'conference stage'],
  'symposium': ['university auditorium', 'academic conference'],
  'toastmaster': ['gala banquet', 'banquet hall'],
  'colloquium': ['university seminar', 'seminar table'],
  'specimen': ['biology jars', 'museum specimens'],
  'apparatus': ['chemistry flasks', 'distillation glass'],
  'observation': ['optical microscope', 'scientist microscope'],
  'placebo': ['white tablets', 'medicine blister'],
  'control group': ['test tubes', 'laboratory rack'],
  'exchange rate': ['currency banknotes', 'foreign currency'],
  'import duty': ['border cargo', 'port containers'],
  'trade deficit': ['stacked containers', 'cargo harbor'],
  'purchasing power': ['supermarket checkout', 'grocery store'],
  'census': ['city crowd', 'busy pedestrians'],
  'life expectancy': ['senior park', 'elderly couple'],
  'outlier': ['yellow umbrella', 'colorful umbrellas'],
  'regression': ['analytics monitor', 'data dashboard'],
  'median': ['stone cairn', 'balanced stones'],
  'predictive modeling': ['weather supercomputer', 'globe projection'],
  'bibliography': ['card catalog', 'library archive'],
  'archival': ['archive shelves', 'document boxes'],
  'repository': ['modern library', 'library atrium'],
  'citation': ['academic journal', 'open journal'],
  'marine biology': ['scuba diver', 'coral reef'],
  'coral bleaching': ['bleached coral', 'coral reef'],
  'estuary': ['river delta', 'aerial estuary'],
  'keystone species': ['sea otter', 'kelp forest'],
  'phytoplankton': ['phytoplankton bloom', 'ocean NASA'],
  'overfishing': ['fishing trawler', 'fishing net'],
  'invasive species': ['lionfish reef', 'red lionfish'],
  'salinity': ['salt ponds', 'salt pans'],
  'biome': ['Amazon rainforest', 'river jungle'],
  'symbiotic': ['clownfish anemone', 'coral clownfish'],
  'trophic cascade': ['gray wolf', 'Yellowstone wolf'],
  'spawning ground': ['salmon river', 'spawning salmon'],
  'supply chain': ['container crane', 'cargo port'],
  'procurement': ['warehouse pallets', 'inventory warehouse'],
  'offshoring': ['electronics factory', 'factory floor'],
  'warehousing': ['distribution warehouse', 'warehouse aisles'],
  'consignment': ['wooden crates', 'cargo dock'],
  'intermodal': ['intermodal train', 'container crane'],
  'cold chain': ['cargo truck', 'logistics truck'],
  'neuroplasticity': ['fluorescent neurons', 'brain microscopy'],
  'working memory': ['whiteboard notes', 'sticky notes'],
  'stimulus': ['human iris', 'eye macro'],
  'encryption': ['fiber cables', 'network server'],
  'ransomware': ['dark laptop', 'computer padlock'],
  'two-factor authentication': ['smartphone laptop', 'mobile login'],
  'phishing': ['laptop email', 'open laptop'],
  'data breach': ['server rack', 'data room'],
  'cryptography': ['Enigma machine', 'cipher machine'],
  'malware': ['circuit microchip', 'motherboard macro'],
  'firewall': ['ethernet router', 'network switch'],
  'biometric': ['fingerprint scanner', 'biometric lock'],
  'digital transformation': ['smart warehouse', 'automated warehouse'],
  'cloud computing': ['cloud data center', 'server aisle'],
  'digitization': ['book scanner', 'library archive'],
  'bandwidth': ['fiber optic', 'glowing fibers'],
  'edge computing': ['5G antenna', 'telecom tower'],
  'virtualization': ['blade server', 'server racks'],
  'data migration': ['patch panel', 'fiber switch'],
  'dissertation': ['university thesis', 'bound books'],
  'curriculum': ['lecture hall', 'university books'],
  'matriculation': ['Oxford quadrangle', 'Cambridge college'],
  'accord': ['diplomatic summit', 'flags conference'],
  'sanction': ['border checkpoint', 'customs barrier'],
  'bilateral': ['diplomatic flags', 'summit table'],
  'multilateral': ['UN chamber', 'international summit'],
  'rhetoric': ['Epidaurus theater', 'Greek amphitheater'],
  'monograph': ['leather volume', 'antique library'],
  'conglomerate': ['financial skyscrapers', 'glass towers'],
  'epidemiology': ['virology lab', 'biosafety lab'],
  'forensic inquiry': ['laboratory microscope', 'evidence bench'],
  'consumerism': ['shopping mall', 'mall escalators'],
  'arbitration': ['conference hall', 'oak table'],
  'litigation': ['courthouse columns', 'Supreme Court'],
  'subpoena': ['wax seal', 'legal document'],
  'consortium': ['corporate towers', 'glass skyline'],
  'the tip of the iceberg': ['Arctic iceberg', 'blue iceberg'],
  'cosmopolitan': ['London street', 'New York'],
  'diaspora': ['Chinatown gate', 'Chinatown street'],
  'mutation': ['DNA helix', 'DNA model'],
  'hereditary': ['heirloom corn', 'colorful maize'],
  'therapeutic': ['pharmacy vials', 'medicine lab'],
  'bioethics': ['petri microscope', 'biotech glass'],
  'synthesize': ['chemistry glassware', 'laboratory flasks'],
  'metropolitan sprawl': ['urban sprawl', 'aerial suburbs'],
  'gold standard': ['gold bullion', 'gold bars'],
  'op-ed': ['reading newspaper', 'broadsheet coffee'],
  'geometric harmony': ['Nautilus shell', 'spiral staircase'],
  'correspondence': ['handwritten letters', 'vintage envelopes'],
  'geopolitics': ['antique globe', 'world globe'],
  'imperialism': ['colonial palace', 'historic palace'],
  'armistice': ['peace memorial', 'white doves'],
  'watershed': ['mountain river', 'forested valley'],
  'infectious agent': ['electron microscope', 'virus micrograph'],
  'environmental custodianship': ['forest rangers', 'lush forest'],
  'op-ed column': ['folded newspaper', 'newspaper table'],
  'media hype': ['press photographers', 'camera lenses'],
  'retrofit': ['glass brick', 'modern atrium'],
  'zoning': ['architectural model', 'city model'],
  'biophilic': ['vertical forest', 'green facade'],
  'pedestrianize': ['pedestrian street', 'cobblestone plaza'],
  'sprawl': ['aerial suburbs', 'suburban grid'],
  'infrastructure': ['suspension bridge', 'cable bridge'],
  'gentrification': ['brick cafes', 'historic loft'],
  'footprint': ['green roof', 'eco roof'],
  'liveability': ['urban park', 'bike lane'],
  'population profile': ['Tokyo street', 'diverse pedestrians'],
  'autodidact': ['reading library', 'library desk']
};

// Bad filename / title patterns to reject (unless word specifically asks for them)
const BAD_TITLE_RE = /\b(flag of|coat of arms|emblem|seal of|logo|favicon|icon|pictogram|diagram|flowchart|graph|chart|blank map|locator map|route map|subway map|screenshot|screen shot|book cover|title page|frontispiece|cover art|djvu|pdf|svg|gravestone|tombstone|headstone|mugshot|signature of|autograph|postage stamp|wikisource|wikipedia|wikimedia|commons-logo|stub|disambig|self-portrait|portrait of|headshot|caricature|cartoon|meme|flyer|brochure|advertisement|banner|receipt|invoice|front page|newspaper clipping|sheet music|scan of|page \d+|catalog|catalogue|herbarium|diplodocus|skeleton|fossil|plate \d+|fig\.\s*\d+|biodiversity heritage|internet archive|farmers of forty|everything for the garden|homebuilt|sitting-out area)\b/i;

const ALLOW_DOC_WORDS = new Set([
  'manuscript', 'chronicle', 'treaty', 'constitution', 'blueprint', 'inscription',
  'hieroglyph', 'ballot', 'voucher', 'memorandum', 'subpoena', 'editorial',
  'op-ed', 'op-ed column', 'correspondence', 'bibliography', 'citation',
  'questionnaire', 'dissertation', 'monograph', 'article', 'past participle',
  'quotation marks', 'word order', 'complex sentence', 'compound sentence'
]);

const ALLOW_HISTORIC_WORDS = new Set([
  'ancient', 'prehistoric', 'dynasty', 'pioneer', 'armistice', 'cryptography',
  'era', 'colonial', 'manuscript', 'chronicle', 'relic', 'artifact', 'tomb',
  'imperialism', 'nostalgia', 'previous', 'century'
]);

// Accepted open licenses (strict allowlist)
function normalizeLicense(raw) {
  if (!raw) return null;
  const s = String(raw).replace(/<[^>]*>/g, '').trim();
  const up = s.toUpperCase();
  if (/(NC|ND|NON-COMMERCIAL|NO DERIV|FAIR USE|COPYRIGHTED|ALL RIGHTS RESERVED|RESTRICTED|PROPRIETARY)/.test(up)) {
    return null;
  }
  if (/^(CC0|CC-ZERO|PUBLIC DOMAIN|PD\b|PDM|PD-)/.test(up)) {
    return up.startsWith('CC0') ? 'CC0 1.0' : 'Public Domain';
  }
  const ccBySa = up.match(/CC[\s-]BY[\s-]SA[\s-]?(\d\.\d)?/);
  if (ccBySa) return 'CC BY-SA' + (ccBySa[1] ? ' ' + ccBySa[1] : '');
  const ccBy = up.match(/CC[\s-]BY[\s-]?(\d\.\d)?/);
  if (ccBy) return 'CC BY' + (ccBy[1] ? ' ' + ccBy[1] : '');
  if (up === 'BY-SA') return 'CC BY-SA';
  if (up === 'BY') return 'CC BY';
  if (up === 'PEXELS LICENSE') return 'Pexels License';
  return null;
}

function cleanAuthor(raw, fallback) {
  if (!raw) return fallback;
  let stripped = String(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  // Deduplicate Wikimedia bilingual spans like "Unknown author Unknown author"
  const half = Math.floor(stripped.length / 2);
  if (half > 3 && stripped.slice(0, half).trim().toLowerCase() === stripped.slice(half).trim().toLowerCase()) {
    stripped = stripped.slice(0, half).trim();
  }
  if (!stripped || /^unknown(\s+(author|photographer|artist))?$/i.test(stripped)) return fallback;
  return stripped.length > 56 ? stripped.slice(0, 53).trim() + '…' : stripped;
}

// ---------------------------------------------------------------------------
// 6. Polite Rate-Limited Fetch with Retry/Backoff
// ---------------------------------------------------------------------------
const sleep = ms => new Promise(r => setTimeout(r, ms));

let openverseBlockedUntil = 0;

async function fetchWithRetry(url, headers = {}, maxAttempts = 3, timeoutMs = 15000) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, ...headers },
        signal: ctrl.signal
      });
      clearTimeout(timer);

      if (res.status === 429 || res.status === 503 || res.status === 502) {
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        const waitMs = retryAfter > 0
          ? Math.min(retryAfter * 1000, 12000)
          : Math.min(1200 * Math.pow(2, attempt - 1) + Math.random() * 400, 10000);
        if (attempt < maxAttempts) {
          await sleep(waitMs);
          continue;
        }
        return res;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < maxAttempts) {
        await sleep(700 * attempt + Math.random() * 300);
      }
    }
  }
  throw lastErr || new Error('Fetch failed');
}

// ---------------------------------------------------------------------------
// 7. Source APIs: Pexels (optional), Wikimedia Commons (primary), Openverse (fallback)
// ---------------------------------------------------------------------------
function buildQueriesForItem(item) {
  const queries = [];
  const ov = QUERY_OVERRIDES[item.key];
  if (Array.isArray(ov)) {
    for (const q of ov) queries.push(q);
  } else if (typeof ov === 'string') {
    queries.push(ov);
  } else {
    const primary = item.en.split('/')[0].replace(/['"]/g, '').trim();
    if (primary) queries.push(primary);
  }
  return [...new Set(queries.map(q => q.trim()).filter(Boolean))];
}

function scoreCandidate(cand, item) {
  const ratio = cand.width && cand.height ? cand.width / cand.height : 1.5;
  if (ratio < 0.75 || ratio > 2.65) return -1;
  if (cand.width && cand.width < 360) return -1;
  if (cand.height && cand.height < 240) return -1;

  const title = String(cand.title || '');
  if (!ALLOW_DOC_WORDS.has(item.key) && BAD_TITLE_RE.test(title)) {
    return -1;
  }
  if (!ALLOW_HISTORIC_WORDS.has(item.key) && /\b(18\d\d|190\d|191\d|192\d|193\d)\b/.test(title)) {
    return -1;
  }
  if (/\.svg(\b|$)|\.gif(\b|$)|\.tiff?(\b|$)|\.pdf(\b|$)|\.djvu(\b|$)/i.test(title)) {
    return -1;
  }

  let score = 50;
  // Prefer landscape aspect ratio close to 3:2 (1.5)
  const ratioDiff = Math.abs(ratio - 1.5);
  score += Math.max(0, 30 - ratioDiff * 35);

  // Prefer JPEG photographs over PNG (PNGs on Wikimedia are often icons/diagrams)
  if (cand.mime === 'image/jpeg') score += 20;
  else if (cand.mime === 'image/webp') score += 16;
  else if (cand.mime === 'image/png') score -= 14;

  // Prefer high-res originals (real modern digital photos)
  if (cand.width >= 1200 && cand.height >= 800) score += 14;
  else if (cand.width >= 640) score += 6;

  // Bonus if CC0 / CC BY-SA 4.0 (more likely modern color photo than 1900s PD scan)
  if (cand.license === 'CC0 1.0' || /4\.0/.test(cand.license)) score += 8;
  else if (cand.license === 'Public Domain' && !ALLOW_HISTORIC_WORDS.has(item.key)) score -= 6;

  // Slight bonus if title contains a keyword from override or word
  const lowerTitle = title.toLowerCase();
  const q0 = Array.isArray(QUERY_OVERRIDES[item.key]) ? QUERY_OVERRIDES[item.key][0] : (QUERY_OVERRIDES[item.key] || item.key);
  const qWords = String(q0).toLowerCase().split(/\s+/).filter(w => w.length >= 4);
  for (const qw of qWords) {
    if (lowerTitle.includes(qw)) score += 6;
  }

  return score;
}

async function searchPexels(query, item, usedKeys) {
  if (!PEXELS_API_KEY) return [];
  const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=landscape&per_page=6`;
  const res = await fetchWithRetry(url, { Authorization: PEXELS_API_KEY }, 2, 12000);
  if (!res || !res.ok) return [];
  const data = await res.json();
  const out = [];
  for (const p of data.photos || []) {
    const key = `pexels:${p.id}`;
    if (usedKeys.has(key)) continue;
    const downloadUrl = (p.src && (p.src.medium || p.src.large)) || '';
    if (!downloadUrl) continue;
    const cand = {
      uniqueKey: key,
      title: p.alt || query,
      downloadUrl,
      width: p.width || 800,
      height: p.height || 533,
      mime: 'image/jpeg',
      source: 'Pexels',
      author: cleanAuthor(p.photographer, 'Pexels photographer'),
      license: 'Pexels License',
      sourceUrl: p.url || 'https://www.pexels.com/'
    };
    const sc = scoreCandidate(cand, item);
    if (sc > 0) out.push({ ...cand, score: sc + 15 });
  }
  return out.sort((a, b) => b.score - a.score);
}

async function searchWikimedia(query, item, usedKeys) {
  const gsr = `${query} filetype:bitmap`;
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json' +
    '&generator=search&gsrnamespace=6&gsrlimit=10' +
    '&gsrsearch=' + encodeURIComponent(gsr) +
    '&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=640';

  const res = await fetchWithRetry(url, { Accept: 'application/json' }, 3, 14000);
  if (!res || !res.ok) return [];
  const data = await res.json();
  const pages = Object.values((data.query && data.query.pages) || {});
  const out = [];

  for (const page of pages) {
    const ii = page.imageinfo && page.imageinfo[0];
    if (!ii) continue;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(ii.mime)) continue;
    const ext = ii.extmetadata || {};
    const licRaw = (ext.LicenseShortName && ext.LicenseShortName.value) || (ext.License && ext.License.value) || '';
    const license = normalizeLicense(licRaw);
    if (!license) continue;

    const sourceUrl = ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title || '')}`;
    const uniqueKey = `wm:${page.pageid || page.title}`;
    if (usedKeys.has(uniqueKey) || usedKeys.has(sourceUrl)) continue;

    const downloadUrl = ii.thumburl || ii.url;
    if (!downloadUrl) continue;

    const descText = `${page.title || ''} ${(ext.ObjectName && ext.ObjectName.value) || ''}`;
    const cand = {
      uniqueKey,
      title: descText,
      downloadUrl,
      fallbackUrl: ii.url && ii.url !== downloadUrl && (ii.size || 0) <= 6_000_000 ? ii.url : null,
      width: ii.width || 0,
      height: ii.height || 0,
      mime: ii.mime,
      source: 'Wikimedia Commons',
      author: cleanAuthor(ext.Artist && ext.Artist.value, 'Wikimedia Commons contributor'),
      license,
      sourceUrl
    };
    const sc = scoreCandidate(cand, item);
    if (sc > 0) out.push({ ...cand, score: sc });
  }
  return out.sort((a, b) => b.score - a.score);
}

async function searchOpenverse(query, item, usedKeys) {
  if (Date.now() < openverseBlockedUntil) return [];
  const url =
    'https://api.openverse.org/v1/images/?q=' + encodeURIComponent(query) +
    '&page_size=8&license_type=commercial,modification&aspect_ratio=wide,square&mature=false';

  const res = await fetchWithRetry(url, { Accept: 'application/json' }, 2, 12000);
  if (!res) return [];
  if (res.status === 429) {
    openverseBlockedUntil = Date.now() + 90_000;
    return [];
  }
  if (!res.ok) return [];

  const data = await res.json();
  const out = [];
  for (const r of data.results || []) {
    const lic = normalizeLicense(r.license);
    if (!lic) continue;
    const uniqueKey = `ov:${r.id}`;
    if (usedKeys.has(uniqueKey)) continue;
    if (r.category && r.category !== 'photograph' && r.category !== 'unknown') continue;

    const ext = String(r.filetype || '').toLowerCase();
    if (ext && !['jpg', 'jpeg', 'png', 'webp'].includes(ext)) continue;
    const mime = ext === 'png' ? 'image/png' : (ext === 'webp' ? 'image/webp' : 'image/jpeg');

    const downloadUrl = r.thumbnail || r.url;
    if (!downloadUrl) continue;

    const cand = {
      uniqueKey,
      title: r.title || query,
      downloadUrl,
      fallbackUrl: r.url && r.url !== downloadUrl ? r.url : null,
      width: r.width || 800,
      height: r.height || 533,
      mime,
      source: 'Openverse',
      author: cleanAuthor(r.creator, 'Openverse contributor'),
      license: lic + (r.license_version ? ' ' + r.license_version : ''),
      sourceUrl: r.foreign_landing_url || r.detail_url || 'https://openverse.org/'
    };
    const sc = scoreCandidate(cand, item);
    if (sc > 0) out.push({ ...cand, score: sc });
  }
  return out.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// 8. Download & Sharp WebP Optimization (480x320, EXIF stripped, 8–18 KB)
// ---------------------------------------------------------------------------
function isValidWebpBuffer(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= MIN_VALID_BYTES &&
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  );
}

function isValidWebpFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size < MIN_VALID_BYTES) return false;
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(12);
    fs.readSync(fd, hdr, 0, 12, 0);
    fs.closeSync(fd);
    return hdr.slice(0, 4).toString('ascii') === 'RIFF' && hdr.slice(8, 12).toString('ascii') === 'WEBP';
  } catch {
    return false;
  }
}

async function downloadAndOptimizeWebp(cand, destPath) {
  const urls = [cand.downloadUrl, cand.fallbackUrl].filter(Boolean);
  for (const dlUrl of urls) {
    try {
      const res = await fetchWithRetry(dlUrl, { Accept: 'image/webp,image/jpeg,image/png,*/*;q=0.8' }, 3, 18000);
      if (!res || !res.ok) continue;
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (ctype && !ctype.startsWith('image/') && !ctype.includes('octet-stream')) continue;

      const rawBuf = Buffer.from(await res.arrayBuffer());
      if (rawBuf.length < 2000 || rawBuf.length > 18_000_000) continue;

      const meta = await sharp(rawBuf).metadata();
      if (!meta || !meta.width || !meta.height) continue;
      if (meta.width < 220 || meta.height < 150) continue;

      const basePipe = () =>
        sharp(rawBuf)
          .rotate() // Honors EXIF orientation before metadata strip
          .resize(TARGET_W, TARGET_H, { fit: 'cover', position: 'attention' });

      // Default quality 74, effort 5 (metadata automatically stripped without .withMetadata())
      let outBuf = await basePipe().webp({ quality: 74, effort: 5 }).toBuffer();

      // Adaptive step-down for high-frequency foliage/crowd scenes to stay near 10-18 KB target
      if (outBuf.length > MAX_TARGET_BYTES) {
        outBuf = await basePipe().webp({ quality: 60, effort: 5, smartSubsample: true }).toBuffer();
        if (outBuf.length > 24000) {
          outBuf = await basePipe().webp({ quality: 50, effort: 5, smartSubsample: true }).toBuffer();
        }
      }

      if (!isValidWebpBuffer(outBuf)) continue;

      const tmpPath = destPath + '.tmp';
      fs.writeFileSync(tmpPath, outBuf);
      fs.renameSync(tmpPath, destPath);
      return outBuf.length;
    } catch {
      // Try next URL / candidate
    }
  }
  return 0;
}

// ---------------------------------------------------------------------------
// 9. Concept Card Entry Builder + Manifest Persistence
// ---------------------------------------------------------------------------
function makeConceptEntry(item) {
  const c = VocabConcepts.classifyConcept(item);
  return {
    vid: item.vid,
    en: item.en,
    day: item.day,
    stage: item.stage,
    cefr: item.cefr,
    kind: 'concept',
    concept: {
      category: c.category,
      accentTone: c.accentTone,
      iconKey: c.iconKey,
      collocation: c.collocation
    }
  };
}

function computeManifestStats(itemsMap) {
  const entries = Object.values(itemsMap);
  let photos = 0;
  let concepts = 0;
  let stage1to4Total = 0;
  let stage1to4Photos = 0;
  let totalBytes = 0;

  for (const e of entries) {
    if (e.stage <= 4) stage1to4Total++;
    if (e.kind === 'photo' && e.file) {
      photos++;
      if (e.stage <= 4) stage1to4Photos++;
      totalBytes += Number(e.bytes) || 0;
    } else {
      concepts++;
    }
  }

  return {
    total: entries.length,
    photos,
    concepts,
    stage1to4Total,
    stage1to4Photos,
    stage1to4PhotoCoveragePct: stage1to4Total ? Number(((stage1to4Photos / stage1to4Total) * 100).toFixed(1)) : 0,
    totalBytes,
    totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    avgPhotoKB: photos ? Number((totalBytes / photos / 1024).toFixed(1)) : 0
  };
}

function saveManifestAtomic(itemsMap) {
  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  const sortedItems = {};
  for (const vid of Object.keys(itemsMap).sort()) {
    sortedItems[vid] = itemsMap[vid];
  }
  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    stats: computeManifestStats(sortedItems),
    items: sortedItems
  };
  const tmp = MANIFEST_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, MANIFEST_PATH);
  return payload.stats;
}

// ---------------------------------------------------------------------------
// 10. Per-Item Fetcher & Concurrent Worker Pool
// ---------------------------------------------------------------------------
async function processPhotoItem(item, usedKeys) {
  const queries = buildQueriesForItem(item);
  const destFile = `${item.vid}.webp`;
  const destPath = path.join(MEDIA_DIR, destFile);

  let candidates = [];

  // Source 0: Optional Pexels (if API key configured)
  if (PEXELS_API_KEY) {
    for (const q of queries) {
      try {
        const hits = await searchPexels(q, item, usedKeys);
        if (hits.length) {
          candidates = hits;
          break;
        }
      } catch { /* ignore and fall through */ }
    }
  }

  // Source 1: Wikimedia Commons (primary keyless open-license source)
  if (!candidates.length) {
    for (const q of queries) {
      try {
        const hits = await searchWikimedia(q, item, usedKeys);
        if (hits.length) {
          candidates = hits;
          break;
        }
      } catch { /* ignore and try next */ }
      await sleep(140);
    }
  }

  // Source 2: Openverse API fallback when Wikimedia yields 0 qualifying candidates
  if (!candidates.length) {
    for (const q of queries) {
      try {
        const hits = await searchOpenverse(q, item, usedKeys);
        if (hits.length) {
          candidates = hits;
          break;
        }
      } catch { /* ignore */ }
    }
  }

  // Try top 3 ranked candidates until one downloads & encodes cleanly
  for (const cand of candidates.slice(0, 3)) {
    if (usedKeys.has(cand.uniqueKey) || usedKeys.has(cand.sourceUrl)) continue;
    usedKeys.add(cand.uniqueKey);
    usedKeys.add(cand.sourceUrl);
    const bytes = await downloadAndOptimizeWebp(cand, destPath);
    if (bytes > 0) {
      return {
        vid: item.vid,
        en: item.en,
        day: item.day,
        stage: item.stage,
        cefr: item.cefr,
        kind: 'photo',
        file: destFile,
        bytes,
        alt: item.vi ? `${item.en} — ${item.vi}` : item.en,
        source: cand.source,
        author: cand.author,
        license: cand.license,
        sourceUrl: cand.sourceUrl
      };
    }
    usedKeys.delete(cand.uniqueKey);
    usedKeys.delete(cand.sourceUrl);
  }

  // Second-chance Openverse fallback if Wikimedia candidates failed download
  if (candidates.length && candidates[0].source === 'Wikimedia Commons') {
    try {
      const ovHits = await searchOpenverse(queries[0], item, usedKeys);
      for (const cand of ovHits.slice(0, 2)) {
        if (usedKeys.has(cand.uniqueKey)) continue;
        usedKeys.add(cand.uniqueKey);
        const bytes = await downloadAndOptimizeWebp(cand, destPath);
        if (bytes > 0) {
          return {
            vid: item.vid,
            en: item.en,
            day: item.day,
            stage: item.stage,
            cefr: item.cefr,
            kind: 'photo',
            file: destFile,
            bytes,
            alt: item.vi ? `${item.en} — ${item.vi}` : item.en,
            source: cand.source,
            author: cand.author,
            license: cand.license,
            sourceUrl: cand.sourceUrl
          };
        }
        usedKeys.delete(cand.uniqueKey);
      }
    } catch { /* ignore */ }
  }

  return makeConceptEntry(item);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(MEDIA_DIR, { recursive: true });

  const curriculum = loadCurriculumSafe();
  const coreVocab = extractCoreVocab(curriculum);

  // Load existing manifest for resumability
  let itemsMap = {};
  if (fs.existsSync(MANIFEST_PATH)) {
    try {
      const prev = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
      itemsMap = (prev && prev.items) || {};
    } catch {
      itemsMap = {};
    }
  }

  // Track already-used source URLs so images stay unique across all words
  const usedKeys = new Set();
  for (const entry of Object.values(itemsMap)) {
    if (entry && entry.sourceUrl) usedKeys.add(entry.sourceUrl);
  }

  // Filter target set
  const filtered = coreVocab.filter(item => !opts.stages || opts.stages.has(item.stage));

  // Classify upfront
  const photoTargets = [];
  const conceptTargets = [];
  for (const item of filtered) {
    if (shouldFetchPhoto(item)) photoTargets.push(item);
    else conceptTargets.push(item);
  }

  const s14PhotoPlan = photoTargets.filter(x => x.stage <= 4).length;
  const s14TotalPlan = filtered.filter(x => x.stage <= 4).length;

  console.log(
    `Core vocab: ${coreVocab.length} | Selected: ${filtered.length} | ` +
    `Photo plan: ${photoTargets.length} (S1-4: ${s14PhotoPlan}/${s14TotalPlan} = ${s14TotalPlan ? ((s14PhotoPlan / s14TotalPlan) * 100).toFixed(1) : 0}%) | ` +
    `Concept cards: ${conceptTargets.length} | Pexels: ${PEXELS_API_KEY ? 'enabled' : 'skipped'}`
  );

  if (opts.dryRun) {
    console.log('Dry-run complete (no network requests made).');
    return;
  }

  // Populate/update all concept cards immediately (zero network cost)
  for (const item of conceptTargets) {
    const existing = itemsMap[item.vid];
    if (!existing || opts.reclassify || opts.force || existing.kind !== 'concept') {
      itemsMap[item.vid] = makeConceptEntry(item);
    }
  }

  // Determine pending photo downloads (skip existing valid WebP files unless --force)
  const pendingPhotos = [];
  let reusedCount = 0;
  for (const item of photoTargets) {
    const existing = itemsMap[item.vid];
    const webpPath = path.join(MEDIA_DIR, `${item.vid}.webp`);
    if (!opts.force && existing && existing.kind === 'photo' && existing.file && isValidWebpFile(webpPath)) {
      // Refresh byte size if missing
      if (!existing.bytes) existing.bytes = fs.statSync(webpPath).size;
      reusedCount++;
      continue;
    }
    pendingPhotos.push(item);
  }

  const toRun = pendingPhotos.slice(0, opts.limit);
  console.log(`Reused valid WebPs: ${reusedCount} | Pending photo fetches: ${toRun.length} (concurrency=${opts.concurrency})`);

  if (toRun.length === 0) {
    const stats = saveManifestAtomic(itemsMap);
    console.log('Manifest up to date:', JSON.stringify(stats));
    return;
  }

  // Save clean snapshot on Ctrl+C
  let interrupted = false;
  const onSignal = () => {
    if (interrupted) process.exit(1);
    interrupted = true;
    console.log('\nInterrupted — saving incremental manifest...');
    saveManifestAtomic(itemsMap);
    process.exit(0);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  const startedAt = Date.now();
  let cursor = 0;
  let completed = 0;
  let fetchedPhotos = 0;
  let fallbackConcepts = 0;

  async function worker() {
    while (!interrupted) {
      const idx = cursor++;
      if (idx >= toRun.length) return;
      const item = toRun[idx];

      const result = await processPhotoItem(item, usedKeys);
      itemsMap[item.vid] = result;
      completed++;
      if (result.kind === 'photo') fetchedPhotos++;
      else fallbackConcepts++;

      if (completed % 15 === 0 || completed === toRun.length) {
        const stats = saveManifestAtomic(itemsMap);
        const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(0);
        console.log(
          `[${completed}/${toRun.length}] +${fetchedPhotos} photos, ${fallbackConcepts} fallback concepts | ` +
          `Total photos: ${stats.photos} (S1-4: ${stats.stage1to4Photos}/${stats.stage1to4Total} = ${stats.stage1to4PhotoCoveragePct}%) | ` +
          `${stats.totalMB} MB (avg ${stats.avgPhotoKB} KB) | ${elapsedSec}s`
        );
      }

      // Polite spacing between Wikimedia/Openverse queries
      await sleep(160);
    }
  }

  const workers = [];
  for (let w = 0; w < opts.concurrency; w++) {
    workers.push(worker());
  }
  await Promise.all(workers);

  const finalStats = saveManifestAtomic(itemsMap);
  console.log('\n=== FETCH PIPELINE COMPLETE ===');
  console.log(JSON.stringify(finalStats, null, 2));
}

main().catch(err => {
  console.error('Fatal error in fetch-vocab-images.js:', err);
  process.exit(1);
});

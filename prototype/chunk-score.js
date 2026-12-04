/* 词块价值算法：透明度打分 + 频次估算 + 词块命中检测（价值台 / 写作页共用）
 *
 * 设计依据：项目文档 §4.2「价值四象限」——判断一个词块值不值得背，只看两件事：
 *   1) 能不能从字面猜出意思（透明度，越高越不值钱）
 *   2) 考试出现得频不频（频次）
 *
 * 这里给的是「可解释的启发式」，不是真理：每个结论都带 reasons，
 * 界面上让用户一眼看懂为什么，并且允许人工改。
 */
(function () {
  // 高频功能词：不参与"内容词是否常见"的判断
  var FUNCTION_WORDS = new Set((
    "a an the and or but of to in on at for with by from as that this these those it its " +
    "is are was were be been being am do does did have has had will would can could may might " +
    "must shall should not no so if then than when while where who whom whose which what how " +
    "why all any each every some many much more most other another such same own only very just " +
    "also too still yet even again once here there now up down out off over under into onto about " +
    "after before between through during without within against among around upon per via"
  ).split(/\s+/));

  // 常见内容词（大致按"日常高频"取），命中越多，字面越容易猜
  var COMMON_CONTENT = new Set((
    "take make give get go come see look find know think want need use work good bad big small " +
    "new old long short high low day time year people person place thing way hand head move keep " +
    "leave put run walk read write speak hear feel hold bring buy sell pay send open close start " +
    "stop help show tell ask answer live play learn teach study love like mind matter point part " +
    "side end group team company student teacher school life world country city family friend " +
    "water food book car home house room door money business government market price case example " +
    "number problem question idea reason result change chance sense fact form kind type level " +
    "order power right support service system value area body child"
  ).split(/\s+/));

  // 轻动词：这些词打头、意思基本由后面名词决定，透明度高、价值低
  var LIGHT_VERBS = new Set(["make", "take", "give", "have", "do", "get", "pay", "put", "hold", "bring"]);

  var PARTICLES = new Set(["of", "to", "with", "for", "on", "in", "at", "by", "up", "out", "off", "into", "from", "about", "upon", "as", "over", "through", "against", "between", "among", "without", "despite", "toward", "towards", "beyond", "during", "except"]);

  var ARTICLES = new Set(["a", "an", "the"]);

  // 代词/占位符：词块骨架，含这些说明它是结构型搭配
  var SLOTS = new Set(["oneself", "yourself", "myself", "himself", "herself", "itself", "ourselves", "yourselves", "themselves", "one", "ones", "sb", "sth", "somebody", "something"]);

  var PRONOUNS = ["myself", "yourself", "himself", "herself", "itself", "oneself", "ourselves", "yourselves", "themselves", "him", "her", "them", "himself", "herself"];

  var PRONOUN_SLOTS = ["oneself", "yourself", "myself", "himself", "herself", "itself", "ourselves", "yourselves", "themselves"];

  // 不规则变化：只收常见考试词，够用即可
  var IRREGULAR = {
    be: ["am", "is", "are", "was", "were", "been", "being"],
    go: ["went", "gone"], have: ["has", "had", "having"], do: ["does", "did", "done", "doing"],
    take: ["took", "taken"], make: ["made"], get: ["got", "gotten"], give: ["gave", "given"],
    come: ["came"], see: ["saw", "seen"], find: ["found"], hold: ["held"], keep: ["kept"],
    leave: ["left"], lose: ["lost"], pay: ["paid"], put: ["put"], run: ["ran"], say: ["said"],
    sit: ["sat"], stand: ["stood"], think: ["thought"], understand: ["understood"],
    write: ["wrote", "written"], become: ["became"], begin: ["began", "begun"],
    bring: ["brought"], build: ["built"], buy: ["bought"], catch: ["caught"],
    choose: ["chose", "chosen"], deal: ["dealt"], drive: ["drove", "driven"],
    fall: ["fell", "fallen"], feel: ["felt"], fight: ["fought"], forget: ["forgot", "forgotten"],
    grow: ["grew", "grown"], hear: ["heard"], lead: ["led"], learn: ["learnt", "learned"],
    meet: ["met"], read: ["read"], rise: ["rose", "risen"], seek: ["sought"],
    sell: ["sold"], send: ["sent"], show: ["showed", "shown"], speak: ["spoke", "spoken"],
    spend: ["spent"], teach: ["taught"], tell: ["told"], throw: ["threw", "thrown"],
    wear: ["wore", "worn"], win: ["won"], break: ["broke", "broken"], bear: ["bore", "borne"],
    arise: ["arose", "arisen"], undergo: ["underwent", "undergone"], overtake: ["overtook", "overtaken"],
    undertake: ["undertook", "undertaken"], strive: ["strove", "striven"], draw: ["drew", "drawn"],
    lie: ["lay", "lain"], lay: ["laid"], spread: ["spread"], cost: ["cost"],
    child: ["children"], person: ["people"], man: ["men"], woman: ["women"],
    foot: ["feet"], tooth: ["teeth"], mouse: ["mice"], criterion: ["criteria"],
    phenomenon: ["phenomena"], crisis: ["crises"], analysis: ["analyses"]
  };

  // 考试核心词（用于频次估算：内容词越常考，词块越可能高频出现）
  var EXAM_CORE = new Set((
    "account address advance affect afford approach argue assume attach attempt attend attract " +
    "available aware balance benefit blame capable cause challenge claim concern conduct confirm " +
    "consider contribute convince demand depend determine develop differ distinguish effort emerge " +
    "encourage engage ensure establish evidence expect experience expose express extend factor " +
    "focus force identify impact imply improve include indicate influence involve issue maintain " +
    "matter measure method obtain occur offer oppose option perform permit persuade prevent " +
    "produce propose prove provide pursue range reach recognize reduce reflect regard relate " +
    "remain require respond reveal seek serve significant source struggle suggest support " +
    "suppose tend threat treat vary aware adapt adopt comply confront consensus constrain " +
    "contradict deteriorate eliminate enhance exert advocate alleviate anticipate assert " +
    "attribute compensate abandon address appreciate capital subject absorb accuse appeal " +
    "assess attain avail abuse achieve acquire adjust admire admit adopt allocate analogy " +
    "apparent appropriate arbitrary ascertain aspect assemble assign assist associate " +
    "authentic authority awareness behalf bias bulk campaign capacity cease circumstance " +
    "cite collapse commit commodity compel compensate competent complement complex comprehensive " +
    "compromise conceive concentrate concept conclude concrete condemn confine conflict " +
    "consequence conservative considerable consist consistent constitute consult consume " +
    "contemporary content context contract contrast controversy convention convert convey " +
    "cooperate coordinate cope corporate correspond crucial cultivate curious decline dedicate " +
    "defeat defect defend define delay deliberate delicate deliver demonstrate deny derive " +
    "descend deserve despite detect devote diminish discipline discriminate dismiss dispute " +
    "distinct distribute diverse domestic dominate drastic duration dynamic economy elaborate " +
    "elegant element eliminate embrace emphasis employ enable encounter endure enforce engage " +
    "enhance enormous enterprise entire entitle environment equip equivalent era essential " +
    "estate estimate ethical evaluate eventual evident evolve exaggerate exceed exception " +
    "excess exclude execute exhibit expand expense explicit exploit explore expose extend " +
    "external extreme facility fascinate feature federal feedback finance flexible flourish " +
    "fluctuate formulate fragile framework fulfill fundamental furthermore generate genuine " +
    "grant guarantee guideline harbor harmony Hence hierarchy highlight hostile humble " +
    "hypothesis identical ignorance illustrate imagine immune implement imply impose incentive " +
    "incidence incline income incorporate increasingly incredible indicate indifferent " +
    "indispensable induce inevitable infer inflation inherent inherit initial initiative " +
    "innocent innovation insist inspect inspire install instance institute instruct insurance " +
    "integrate integrity intellectual intend intense interact interpret intervene intrinsic " +
    "invest investigate invisible invoke involve isolate justify lack landscape latter launch " +
    "legal legislation legitimate leisure liberal license likelihood likewise limitation " +
    "literacy literally locate logical loose luxury magnitude majority manipulate margin " +
    "mature maximize mechanism medium mental merely migrate minimum minor modify monitor " +
    "moral motive mutual negative neglect negotiate neutral nevertheless notion notify " +
    "notion novelty objective obligation obscure observe obstacle obtain obvious occupy " +
    "offend offset omit ongoing opponent optimistic option orient originate outcome outline " +
    "output overall overcome overlook overtake overwhelm parallel participate particular " +
    "passive patent perceive permanent persist perspective phase phenomenon philosophy " +
    "portion positive possess potential practical precede precise predict prefer prejudice " +
    "preliminary premise prescribe presence preserve prestige presume prevail previous " +
    "priority privacy procedure proceed profession prohibit prominent promote prompt proper " +
    "property proportion prospect protest prove provision provoke pursue qualify quantity " +
    "radical random rate ratio rational react realistic reasonable recall receipt recession " +
    "recipient reckon recognition recommend reconcile recover recruit reduce refer reflect " +
    "reform refuse regard regime register regulate reinforce reject relevant reliable relief " +
    "reluctant rely remedy remove render repeat replace represent reputation request require " +
    "resemble resent reserve reside resign resist resolve resort resource respond restore " +
    "restrain restrict retain retire reveal revenue reverse revise reward rigid rigorous " +
    "rival rough routine rural sacrifice satisfy scarce scenario scheme scope secure seek " +
    "select sensitive sequence series shift shortage significant similar simulate " +
    "simultaneous slight sophisticated source specific specify spectrum speculate sphere " +
    "stable stake standard statistics status steady stimulate strain strategy stress " +
    "strict strike structure struggle submit subsequent subsidy substantial substitute " +
    "subtle sufficient sum summary superior supplement suppose suppress supreme surface " +
    "surplus survey survive suspect sustain switch symbol sympathy symptom tackle talent " +
    "target technique temporary tempt tendency tension terminate testimony theme theoretical " +
    "thereby thorough threaten thrive tolerance tolerate trace tradition transfer transform " +
    "transit transmit transparent trend trial trigger triumph tropical ultimate undergo " +
    "underlie undertake uniform unique universal urban urge utilize valid vanish variable " +
    "vehicle venture verify version vertical vessel victim vigorous violate virtual virtue " +
    "visible vision vital vivid volume voluntary vulnerable whereas widespread withdraw " +
    "witness worthwhile yield"
  ).split(/\s+/));

  function tokenize(text) {
    return String(text || "").toLowerCase().match(/[a-z']+/g) || [];
  }

  function morphology(word) {
    var w = String(word || "").toLowerCase();
    var out = [w];
    if (!/^[a-z']+$/.test(w)) return out;
    if (IRREGULAR[w]) out = out.concat(IRREGULAR[w]);

    if (/(s|x|z|ch|sh|o)$/.test(w)) out.push(w + "es");
    else out.push(w + "s");
    if (w.indexOf("'") !== -1) return out;

    if (/e$/.test(w)) {
      out.push(w + "d", w.slice(0, -1) + "ing");
    } else if (/[^aeiou]y$/.test(w)) {
      out.push(w.slice(0, -1) + "ies", w.slice(0, -1) + "ied", w + "ing");
    } else {
      out.push(w + "ed", w + "ing", w + w.slice(-1) + "ed", w + w.slice(-1) + "ing");
    }
    out.push(w + "ly");
    return out.filter(function (item, index) { return out.indexOf(item) === index; });
  }

  /**
   * 句子中是否真的用上了这个词块。
   * 容忍：大小写、屈折变化（abandoned）、代词替换（oneself → himself）、
   *       sb/sth 占位、A/B 占位（attribute A to B）。
   */
  function chunkHit(sentence, chunk) {
    var tokens = tokenize(sentence);
    var rawWanted = String(chunk || "").match(/[A-Za-z']+/g) || [];
    if (!tokens.length || !rawWanted.length) return false;

    for (var start = 0; start < tokens.length; start++) {
      var cursor = start;
      var matched = 0;

      for (var t = 0; t < rawWanted.length; t++) {
        var original = rawWanted[t];
        var token = original.toLowerCase();
        var wildcard = original === "A" || original === "B" || token === "sb" || token === "sth";
        var variants = null;
        if (!wildcard) {
          variants = (token === "oneself" || PRONOUN_SLOTS.indexOf(token) !== -1)
            ? PRONOUNS
            : morphology(token);
        }

        var found = -1;
        var limit = Math.min(tokens.length, cursor + 4);
        for (var i = cursor; i < limit; i++) {
          if (!variants) { found = i; break; }
          if (variants.indexOf(tokens[i]) !== -1) { found = i; break; }
        }
        if (found === -1) break;
        cursor = found + 1;
        matched++;
      }

      if (matched === rawWanted.length) return true;
    }
    return false;
  }

  /** 透明度 0–100：越高越"字面能猜出"，价值越低 */
  function transparency(chunk) {
    var text = typeof chunk === "string" ? chunk : (chunk && chunk.chunk) || "";
    var tokens = tokenize(text);
    var content = tokens.filter(function (token) { return !FUNCTION_WORDS.has(token); });
    var hasParticle = tokens.some(function (token) {
      return token !== tokens[0] && PARTICLES.has(token);
    });
    var score = 50;
    var reasons = [];

    if (hasParticle) {
      score -= 12;
      reasons.push("含固定介词/小品词，搭配是钉死的（-12）");
    }
    if (tokens.some(function (token) { return ARTICLES.has(token); })) {
      score += 9;
      reasons.push("含冠词，多为「动 + 冠 + 名」结构（+9）");
    }
    // 轻动词只在前两词是「动词 + (冠词) + 名词」时才算透明；take for granted 这种是死搭配
    var lightVerbPattern = tokens.length <= 2 ||
      (tokens.length === 3 && ARTICLES.has(tokens[1])) ||
      (tokens.length === 3 && !PARTICLES.has(tokens[1]) && !FUNCTION_WORDS.has(tokens[1]));
    if (tokens.length && LIGHT_VERBS.has(tokens[0]) && lightVerbPattern) {
      score += 22;
      reasons.push("轻动词开头（" + tokens[0] + "），意思由后面名词决定（+22）");
    }
    if (tokens.some(function (token) { return SLOTS.has(token); })) {
      score -= 4;
      reasons.push("含 oneself / sb / sth 骨架，结构型搭配（-4）");
    }

    var common = content.filter(function (token) { return COMMON_CONTENT.has(token); }).length;
    if (content.length) {
      var ratio = common / content.length;
      if (ratio === 1) {
        score += 12;
        reasons.push("内容词全是日常高频词（+12）");
      } else if (ratio >= 0.5) {
        score += 5;
        reasons.push("内容词一半以上是日常高频词（+5）");
      } else {
        score -= 4;
        reasons.push("内容词偏书面/低频（-4）");
      }
    }

    if (tokens.length >= 4) { score -= 6; reasons.push("四个词以上，组合更具体（-6）"); }
    if (tokens.length <= 2) { score += 3; reasons.push("两个词以内，容易被拆穿（+3）"); }

    score = Math.max(2, Math.min(98, Math.round(score)));
    return {
      score: score,
      band: score >= 45 ? "transparent" : "opaque",
      label: score >= 45 ? "字面能猜" : "猜不出",
      reasons: reasons
    };
  }

  /** 频次：优先用数据里的 freq（1 高 / 2 中 / 3 低），否则按考试核心词覆盖率估算 */
  function freqEstimate(chunk, word) {
    var text = typeof chunk === "string" ? chunk : (chunk && chunk.chunk) || "";
    var raw = chunk && typeof chunk === "object" ? chunk.freq : null;
    if (raw === 1 || raw === 2 || raw === 3) {
      return { freq: raw, source: "标注", label: ["", "高频", "中频", "低频"][raw] };
    }
    var tokens = tokenize(text);
    var content = tokens.filter(function (token) { return !FUNCTION_WORDS.has(token); });
    var head = word && typeof word === "object" ? String(word.word || "").toLowerCase() : (word ? String(word).toLowerCase() : "");
    var hits = content.filter(function (token) {
      return EXAM_CORE.has(token) || morphologyTokenMatch(token, head);
    }).length;
    var ratio = content.length ? hits / content.length : 0;

    var freq;
    if (ratio >= 0.99 && content.length) freq = 1;
    else if (ratio >= 0.5) freq = 2;
    else freq = 3;

    return { freq: freq, source: "估算", label: ["", "高频", "中频", "低频"][freq] };
  }

  function morphologyTokenMatch(token, head) {
    if (!head) return false;
    if (token === head) return true;
    return morphology(head).indexOf(token) !== -1;
  }

  /** 四象限：必背 / 现场组装 / 暂缓 / 跳过（中频也算在常考一侧，避免错杀） */
  function quadrant(score, freq) {
    var opaque = score < 45;
    var high = freq <= 2;
    if (opaque && high) return { key: "must", label: "必背区", tone: "good", advice: "字面猜不出又常考，优先背" };
    if (!opaque && high) return { key: "assemble", label: "现场组装", tone: "warn", advice: "高频但意思透明，写作时现拼就行" };
    if (opaque && !high) return { key: "later", label: "暂缓区", tone: "soft", advice: "难但低频，遇到再背" };
    return { key: "skip", label: "直接跳过", tone: "bad", advice: "透明又低频，不占卡片槽位" };
  }

  window.ChunkScore = {
    tokenize: tokenize,
    morphology: morphology,
    chunkHit: chunkHit,
    transparency: transparency,
    freqEstimate: freqEstimate,
    quadrant: quadrant
  };
})();

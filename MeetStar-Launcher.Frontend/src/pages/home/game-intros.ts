/**
 * 首页副标题的游戏介绍数据（2026-12 由用户提供的文案汇总导入，81 条）。
 * 键是标题的 slug，规则与封面目录一致（game-covers.ts 的 coverSlug）；
 * 属内容数据，维护时直接改表尾追加，中文表 INTROS_ZH 必填、英文表 INTROS_EN 可缺。
 */
import { coverSlug } from '../../games/game-covers'
import type { ContentLocale } from '../../i18n/content-locale'

const INTROS_ZH: Record<string, string> = {
  'a-game-of-dwarves':
    '统领一群矮人挖掘地下城：采矿、建造、科研亲力亲为，把族人训练成战士与工匠，还要提防越挖越深时惊醒的地底野兽。',
  'academia-school-simulator':
    '当高中校长不轻松：教室设施随你规划，老师招名师还是凑数、学生闹事如何处置，连厕所不够都要自己扛。',
  'across-the-obelisk':
    '这款合作Roguelite把卡牌构筑搬进冒险：单人或拉上好友组队，从500多张牌里搭配套路，共同迎战强敌、拯救瑟能西亚王国。',
  afterworld:
    '末日北美求生，从一小队幸存者起步：搜集食物水源、探索废墟重拾失落科技，再制定律法、扩张领土，建立横跨大陆的帝国。',
  'age-of-wonders':
    '奇幻战略的开山之作：12个种族、50多位英雄任你驱使，探遗迹、攻城池、结盟友，在光明与黑暗之间决定世界的归属。',
  'age-of-wonders-4':
    '当一回奇幻世界的造物主：自由拼接体型、特质与奥术塑造种族，用魔典让子民进化，在4X帝国与回合制战场的史诗里写下自己的传奇。',
  'age-of-wonders-ii-the-wizard-s-throne':
    '身为永生巫师结社的一员，你从巫师高塔施法、统御十二种族，钻研七系魔法并率军征战，让濒临崩溃的世界重归平衡。',
  'age-of-wonders-iii':
    '从六种领袖职业中择一，招英雄、施魔法、建城拓土，再以全3D回合制战术击溃敌阵，书写属于你的奇幻帝国。',
  'age-of-wonders-planetfall':
    '星际联盟崩塌之后，在废墟星球上择一阵营建国：探索遗迹、研发科技、施展外交，靠回合制战斗杀出一条复兴之路。',
  'age-of-wonders-shadow-magic':
    '巫术失控、暗影入侵，你统合各族、借七大魔法领域施法，从地表一路打进诡谲的暗影世界，重建失序的魔法王国。',
  'ancient-space':
    '全3D星战里，你指挥舰队深入神秘的黑色区域：边建造升级舰队、边执行护航与潜入任务，在实时星际战斗中杀出一条生路。',
  'arsenal-of-democracy-a-hearts-of-iron-game':
    '任选二战国家执掌大局：经营生产、玩转外交与情报，指挥陆海空三军，在1936至1964年的战火里重新书写世界格局。',
  battletech:
    '当雇佣兵指挥官，带机甲小队打回合制硬仗——打断敌机四肢、管控机体散热，回到飞船还得为薪水和维修费精打细算。',
  'cities-skylines':
    '从一片空地开始当市长：铺路、接水电、划住宅商业区，照顾教育医疗与交通，看着小城在你手里长成繁华都市。',
  'cities-skylines-ii':
    '这次的城市会活起来：每个市民都有自己的人生，四季与日夜流转，你铺的每条路、定的每项政策都会引发连锁反应。',
  'cities-in-motion':
    '在维也纳、柏林等四座名城执掌交通，跨越1920至2020百年，用巴士、电车和地铁运送市民，既要有口碑也得赚钱。',
  'cities-in-motion-2':
    '接手一座会成长的动态城市：排时刻表、开公交专用道，应对早晚高峰，在昼夜交替中让巴士、电车、轮渡高效运转。',
  'crusader-kings-complete':
    '十字军之王初代完全版：执掌欧洲望族，周旋于教皇与皇帝之间，积攒声望与虔诚，亲历百年战争、十字军与蒙古铁蹄。',
  'crusader-kings-ii':
    '中世纪封建沙盒：选一位领主，靠联姻、阴谋与征战让血脉延续，在封臣的背叛与蒙古的入侵中守住你的王朝。',
  'crusader-kings-iii':
    '爱、战争与谋略皆是你统治的棋子：经营家族血脉、册封封臣、自创信仰，死亡只是注脚，延续的王朝才是你的史诗。',
  'crusaders-thy-kingdom-come':
    '教皇一声令下，你从五位骑士中选一人东征。从君士坦丁堡打到圣城，滚石与天气皆可左右胜负，老兵越战越珍贵。',
  'darkest-hour-a-hearts-of-iron-game':
    '从萨拉热窝枪响到冷战铁幕落下，半个世纪任你推演。动态外交可改写历史，新AI能同时应对数百种局势。',
  'empire-of-sin':
    '禁酒令下的芝加哥，私酒就是金矿。你是卡彭等14位教父之一，经营酒吧赌场，靠回合制火拼抢地盘、坐稳黑帮王座。',
  'europa-universalis-iii-complete':
    '1453至1789年，世界是一盘三维象棋。贸易、殖民、外交与战争都是棋子，把任一小国博弈成全球帝国。',
  'europa-universalis-iii-divine-wind':
    '远东登场：四大名争夺幕府，中国朝廷周旋于派系与天命之间，游牧大汗以朝贡维生。神风所至，东方自成棋局。',
  'europa-universalis-iv':
    '从 1444 年到 1821 年，你将带领一个国家跨越数代君主，用三类点数经营内政外交，通过贸易和殖民改写近代史。',
  'europa-universalis-rome-gold-edition':
    '重回罗马共和国：元老院派系林立，将领各怀野心。从布匿战争打到帝国前夜，靠贸易与阴谋让地中海成为内海。',
  'europa-universalis-v':
    '近五百年、上百国，史上最庞大的欧陆风云。人口与粮食首次成为筹码，从百年战争推演到革命时代，连后勤都要亲自盘算。',
  foundry:
    '踏入无限体素世界，从徒手造第一台机器起步。铺传送带、架电网、研科技，让流水线越滚越大，最终建成银河级机器人工厂。',
  'for-the-glory-a-europa-universalis-game':
    '1399至1836年，四百余国、上万事件——欧陆风云的硬核加强版。你可以追随真实历史，也能亲手改写每个王朝的结局。',
  'galaxy-of-pen-paper-1':
    '回到1999年，围坐桌边掷骰子。你就是游戏主持人，带队在幻想星海探险、打怪、解锁技能，复古桌游味的回合制太空RPG。',
  'guardians-of-the-wild-sky':
    '驾飞艇遨游云海，驯服有脾气的魔法守护者作伴。在千座浮空岛间建屋、造飞行城堡，还能与好友一起耕种、打怪、征服天空。',
  'hearts-of-iron-2-complete':
    '接过元帅权杖，统率175国中的任意一个。从1936年打到1964年，工厂生产、外交博弈、陆海空协同都在你手中调度。',
  'hearts-of-iron-iii':
    '把二战拆成一万多个省份来打。从师级编制到战区指挥，陆海空三军、后勤与情报缺一不可，细节狂热者的二战沙盘。',
  'hearts-of-iron-iii-semper-fi':
    '钢铁雄心3首个扩展：战区自己画，指挥链直接标在地图上。从一师一旅到整个国家，你能亲自指挥，也能授权给AI代劳。',
  'hearts-of-iron-iv':
    '国策树一展开，二战就不再是定局：德国能转向民主，苏联也可能分裂。工厂、师团编制、前线计划全由你一手规划。',
  'ice-lakes':
    '冰封湖面下藏着大学问：鱼群随季节、天气与冰层地形改变习性。挑好渔具、钻开冰洞，静待冬日里那一下上钩的悸动。',
  'imperator-rome':
    '亚历山大死后，群雄并起。从前304年到罗马帝国建立，管理有脾气的人物与多元人口，选对战术，在继业者废墟上缔造霸业。',
  impire:
    '这次你站在深渊那边。扮演被囚禁的恶魔巴阿尔，挖地牢、设陷阱、招募怪物，把来犯的勇士碾碎成建造巢穴的资源。',
  'king-arthur-the-role-playing-wargame':
    '圆桌骑士集结，卡美洛特拔地而起。你是亚瑟王：在回合制地图探索不列颠，招募兰斯洛特与梅林，再率他们驰骋实时战场。',
  'king-arthur-fallen-champions':
    '三位命运者各领一条剧情线。你在任务制战役中从精英遭遇打到史诗会战，串起亚瑟王系列的黑暗奇幻前传。',
  'king-arthur-ii-the-role-playing-wargame':
    '乱世中的不列颠分崩离析，你扮演亚瑟之子威廉，在信仰与道德间抉择，率众东征西讨：战争、外交、冒险三线并进，魔法与巨兽在即时战场登场。',
  'knights-of-honor':
    '这是一款以骑士为核心的中世纪大战略。你是国王，经营封地、培养骑士，用战争、联姻与间谍手段，把小国推上欧洲霸主之位。',
  'knights-of-pen-and-paper-1-edition':
    '你既是围桌跑团的玩家，也是挥剑的英雄：自己组队、投放怪物、锻造装备，在复古像素里把九十年代桌游的梗玩了个遍。',
  'knights-of-pen-and-paper-2':
    '召集矮人战士与精灵游侠，在主持人的吐槽声里接任务、下副本、打造神装——16位像素画面下，满屏都是极客笑话与跑团彩蛋。',
  'knights-of-pen-and-paper-2-free-edition':
    '免费也能跑团。自定义角色、装备和游戏室，做你的潮人精灵圣骑士，刷怪锻造、动态地牢一应俱全，打不过还能开简单模式。',
  'lego-skylines':
    '在积木城市里，你要先接通水电、备好粮食，再规划房屋与公园——没有说明书，空间无限，唯一规则是盖出你的风格。',
  magicka:
    '水火冰雷随意组合，就能搓出千变万化的法术。约三位好友闯关北欧神话，友军伤害永远开启——队友有时比敌人还致命。',
  'magicka-2':
    '重披巫师袍，五种元素随心叠加。四人联机、友伤常开，咒语乱飞间把队友炸上天是常态——混乱与笑声才是这场冒险的主旋律。',
  'majesty-2':
    '当国王得学会花钱悬赏。插上金币旗帜，英雄们就会自行接单、探路、屠龙，你负责收税，坐享战果。',
  'majesty-2-collection':
    '合集收齐《王权2》本体与造王者、阿达尼亚之战、怪兽王国三大资料片，还附地图编辑器。间接指挥英雄的乐趣，一次玩全。',
  'majesty-gold-hd':
    '间接控制的开山之作：你无法直接指挥英雄，只能用金币勾引那些又贪又倔的家伙去探索、退敌。高清画质下，经典依旧上头。',
  'march-of-the-eagles':
    '回到拿破仑时代的欧洲，你统率列强、缔结同盟、掠夺补给线，在3D全欧地图上展开海陆争霸，为霸权熬过最动荡的十年。',
  millennia:
    '从首座城邦走到太空边疆，你用国家精神塑造文明，在十个时代里权衡经济与危机，每次抉择都可能把历史拐向架空分支。',
  'necropolis-brutal-edition':
    '死亡是常态，也是新开始：每次阵亡都换一座随机地牢。你近身砍杀、搜集装备，独自或拉上三位好友一路深入，直到摸出口。',
  'premium-pool-arena':
    '球杆也有性格：力量、速度、瞄准、旋转各不相同。从单机练球到本地同屏，再到在线锦标赛，打一局手感爽快的街机8球。',
  'prison-architect':
    '这所监狱由你说了算：从牢房到警戒塔亲手规划，雇好狱警与医生，别让洪水、斗殴和暴动毁了心血——囚犯随时准备越狱。',
  'prison-architect-2':
    '把监狱搬进立体空间：跨楼层设计牢房，制定作息与规则。囚犯会结交朋友、树立仇敌，一个疏漏就足以让整座监狱陷入暴动。',
  'race-arcade':
    '俯视视角下的复古飙车：六种座驾从跑车到飞碟，手感各异。除了计时与生涯模式，还能拉上九人同场竞速，或用编辑器造赛道。',
  sengoku:
    '身为日本大名，你要在战国地图上经营家族、赏赐家臣、周旋神道与佛教，必要时请出忍者，一步步问鼎将军之位。',
  'shadowrun-dragonfall-director-s-cut':
    '魔法回归的赛博柏林，你带领影跑者小队接单求生，回合制战斗与魔法交织，逐步揭开巨龙复活的阴谋。',
  'shadowrun-hong-kong-extended-edition':
    '香港自由企业区霓虹闪烁却危机四伏。作为影跑者，你要在回合制交火中周旋于帮派与企业，躲开追捕你的精英警力。',
  'shadowrun-returns':
    '西雅图暗影中藏着一名神秘杀手。你化身影跑者，从贫民窟追踪到企业高塔，靠科技与魔法混搭的回合战术查出真相。',
  'star-trek-infinite':
    '执掌联邦、克林贡等四大派系之一，你能以外交、间谍或舰队战争统一星域，还可招募皮卡德等经典舰长改写星际史。',
  stellaris:
    '从一艘科研船起步，勘测星系、接触异族、扩张疆土，在这片随机生成的星海里缔造属于你的银河帝国。',
  'stranded-alien-dawn':
    '坠落在致命异星，你要照料幸存者的饥饱与健康，把简陋营地筑成堡垒，抵御野兽、疾病与极端天气的轮番考验。',
  'surviving-mars-relaunched':
    '红色星球上的城市营造：从首次登陆、搭建生命维持，到迎接移民、平衡氧气水电，让殖民地在沙暴中长久运转。',
  'surviving-the-aftermath':
    '灾变后重建文明，你招募专家经营殖民地，派人深入废土搜集资源、结交或对抗其他势力，并为每次艰难抉择负责。',
  'sword-of-the-stars-complete-collection':
    '这是经典太空4X的完全合集：你能在回合制星图上扩张帝国、研发科技、设计舰船，再以家园式实时3D海战决胜。',
  'sword-of-the-stars-ii-enhanced-edition':
    '被奴役的硅基种族洛亚人卷土重来。你统率变形舰队扩张疆域，在回合战略与实时交火间研究外星科技，向旧主人复仇。',
  'teleglitch-die-more-edition':
    '研究站里只剩你一个活人。俯视视角下每次闯关都是全新地图，捡零件拼武器，在弹药耗尽前逃出去——死亡即重来。',
  'the-kings-crusade':
    '回到1189年的圣地，你可扮演狮心王理查东征，或作为萨拉丁守卫故土；统率数百士兵攻城略地，改写十字军历史。',
  'the-lamplighters-league':
    '1930年代架空世界，邪恶教廷即将统治全球。你招募身怀绝技的亡命徒，先实时潜入放倒守卫，再转入回合制战斗。',
  'transport-fever-3':
    '从马车到喷气客机与直升机，你规划铁路、公路、航道与航线，用三百多种载具织起运输网，看城镇随线路兴旺。',
  tyranny:
    '暴君凯罗斯已经赢了，而你是他麾下的执法官。在被征服的土地上，巩固新秩序还是暗中反抗，每个抉择都重塑世界。',
  'vampire-the-masquerade-bloodlines-2':
    '沉睡百年的上古血族在现代西雅图醒来。你选氏族、以血催动异能，在宫廷政治漩涡中猎食查案，别暴露真身。',
  'victoria-3':
    '1836到1936年，你治理国家的经济与政治：追踪各阶层诉求，扩张产业、全球贸易、推动改革，在列强环伺中崛起。',
  'victoria-i-complete':
    '把国家从19世纪初的专制王朝带向强国，你以外交、战争、工业化与殖民铺路——终点是自由民主，还是专制深渊？',
  'victoria-ii':
    'P社最硬核的社会模拟，连每个POP都拆开算。你在19世纪推动工业化、政体改革与殖民扩张，于列强夹缝中求强。',
  'warlock-master-of-the-arcane':
    '在阿尔达尼亚化身大法师，你研究法术、召唤军队、经营城邦，用军事、外交或魔法征服对手，甚至把自己修炼成新神。',
  'warlock-2-the-exiled':
    '世界破碎，你被放逐到碎片之境。如今率变形军团杀回阿尔达尼亚，研习法术、借诸神之力，向驱逐你的敌人复仇。',
}

/** 游戏介绍；英文表缺条目时回落中文。清单外游戏返回 null，调用方回落语言包默认文案 */
export function introFor(title: string, locale: ContentLocale = 'zh'): string | null {
  const table = locale === 'en' ? INTROS_EN : INTROS_ZH
  const exact = table[coverSlug(title)] ?? INTROS_ZH[coverSlug(title)]
  if (exact) return exact
  // Steam 显示名常带版本后缀（"Hearts of Iron IV: Cadet Edition"），再按冒号前主标题试一次
  const base = title.split(':')[0]
  if (base === title) return null
  return table[coverSlug(base)] ?? INTROS_ZH[coverSlug(base)] ?? null
}

const INTROS_EN: Partial<Record<string, string>> = {
  'a-game-of-dwarves':
    'Lead a clan of dwarves digging into the underground: mine, build and research hands-on, train warriors and craftsmen, and beware of the beasts your digging may awaken.',
  'academia-school-simulator':
    'Running a high school is no easy task: plan classrooms, decide between star teachers and cheap hires, handle troublemakers, and even fix the shortage of toilets yourself.',
  'across-the-obelisk':
    'This co-op roguelite brings deckbuilding to the adventure: go solo or team up with friends, build combos from 500+ cards, and fight powerful foes to save the kingdom of Senencia.',
  afterworld:
    'Survive post-apocalyptic North America starting from a small band: gather food and water, explore ruins to recover lost technology, then write laws and expand into a continental empire.',
  'age-of-wonders':
    'The landmark fantasy strategy debut: command 12 races and 50+ heroes, explore ruins, besiege cities and forge alliances to decide whether light or dark claims the world.',
  'age-of-wonders-4':
    'Become the architect of a fantasy world: combine body, trait and arcane forms to craft your people, evolve them with tomes of magic, and write your legend across epic 4X empires and tactical battles.',
  'age-of-wonders-ii-the-wizard-s-throne':
    'As a member of an immortal wizard circle, cast spells from your tower, command twelve races and master seven schools of magic to restore balance to a world on the brink.',
  'age-of-wonders-iii':
    'Choose from six leader classes, recruit heroes, cast spells and build cities, then crush enemy lines with full 3D turn-based tactics in your own fantasy saga.',
  'age-of-wonders-planetfall':
    'After the Star Union collapses, build a nation from the ruins: explore sites, research tech and practice diplomacy, fighting turn-based battles to lead your faction to revival.',
  'age-of-wonders-shadow-magic':
    'Sorcery has failed and shadow invades. Unite the races, wield the seven spheres of magic, and fight from the surface into the eerie shadow world to rebuild your realm.',
  'ancient-space':
    'Command fleets in full 3D space combat: build and upgrade while running escort and infiltration missions through the mysterious Black Zone in real-time stellar warfare.',
  'arsenal-of-democracy-a-hearts-of-iron-game':
    'Take command of any WWII nation: manage production, master diplomacy and intelligence, direct armies, navies and air forces, and rewrite 1936-1964 history in the fires of war.',
  battletech:
    'Command a mercenary company of BattleMechs in brutal turn-based combat—blow off enemy limbs, manage heat, then return to the dropship to juggle salaries and repair bills.',
  'cities-skylines':
    'Start as mayor of an empty plot: lay roads, hook up water and power, zone residential and commercial districts, and watch a small town grow into a bustling city in your hands.',
  'cities-skylines-ii':
    'This city feels alive: every citizen lives their own life, seasons and day-night cycles roll by, and every road you pave and policy you set triggers chain reactions.',
  'cities-in-motion':
    'Run transit in four great cities from Vienna to Berlin across 1920-2020, moving citizens by bus, tram and metro while keeping both reputation and profit healthy.',
  'cities-in-motion-2':
    'Take charge of a growing dynamic city: schedule timetables, open bus lanes, handle rush hours, and keep buses, trams and ferries efficient through day and night.',
  'crusader-kings-complete':
    'The original Crusader Kings complete edition: lead a European dynasty, navigate between Pope and Emperor, amass prestige and piety through the Hundred Years War, crusades and Mongol hordes.',
  'crusader-kings-ii':
    'A medieval feudal sandbox: pick a lord, secure your bloodline through marriages, plots and wars, and survive betrayal by vassals and invasion by the Mongols.',
  'crusader-kings-iii':
    'Love, war and intrigue are all pieces of your reign: cultivate your dynasty, grant titles to vassals, found your own faith—death is a footnote, the enduring dynasty is your epic.',
  'crusaders-thy-kingdom-come':
    'Answer the Pope’s call and march east as one of five knights. From Constantinople to the Holy City, rolling stones and weather sway every battle, and veterans grow ever more precious.',
  'darkest-hour-a-hearts-of-iron-game':
    'From the Sarajevo gunshots to the Cold War iron curtain, half a century is yours to replay. Dynamic diplomacy rewrites history while the new AI handles hundreds of situations at once.',
  'empire-of-sin':
    'Prohibition-era Chicago runs on bootleg liquor. As one of 14 bosses like Al Capone, run bars and casinos, fight turn-based turf wars, and claim the criminal throne.',
  'europa-universalis-iii-complete':
    'From 1453 to 1789 the world is a 3D chessboard. Trade, colonization, diplomacy and war are all your pieces—raise any small nation into a global empire.',
  'europa-universalis-iii-divine-wind':
    'The Far East arrives: four daimyo vie for the shogunate, the Chinese court balances factions and the Mandate of Heaven, and nomad khans live on tribute. Where the divine wind blows, the East becomes its own game board.',
  'europa-universalis-iv':
    'You play not a king but the will of a nation itself. From 1444 to 1821, run internal and external affairs with three kinds of points and reshape four centuries of modern history through trade and colonization.',
  'europa-universalis-rome-gold-edition':
    'The Rome chapter of Europa Universalis: guide a Roman faction through senate intrigue, civil war and conquest across the Mediterranean in real-time grand strategy.',
  'europa-universalis-v':
    'Play the age of discovery in its most detailed form yet: guide an early modern state through markets, diplomacy and war as Paradox reimagines its flagship era.',
  foundry:
    'Build an automated factory empire on an alien world: mine, smelt and assemble sprawling production lines while exploring the wilderness and fending off its inhabitants.',
  'for-the-glory-a-europa-universalis-game':
    'A grand-strategy deep cut of the Europa Universalis line: guide your nation through centuries of trade, war and intrigue with the classic engine fans remember.',
  'galaxy-of-pen-paper-1':
    'A loving sci-fi parody of tabletop RPGs: roll dice, follow wild quests and manage a ragtag party through a story-packed campaign with roguelite twists.',
  'guardians-of-the-wild-sky':
    'Tend a floating homestead in a sky-bound wilderness: farm, craft and explore drifting islands while caring for the creatures that share your aerial world.',
  'hearts-of-iron-2-complete':
    'The WWII grand-strategy classic complete collection: command any nation through detailed land, sea and air operations across carefully researched historical scenarios.',
  'hearts-of-iron-iii':
    'Take command in WWII at unprecedented depth: run production, research and politics for any nation from 1936-1948 across a detailed operational-theater map.',
  'hearts-of-iron-iii-semper-fi':
    'The Semper Fi expansion deepens WWII command: refined combat mechanics, new decisions and expanded naval warfare for the definitive Hearts of Iron III experience.',
  'hearts-of-iron-iv':
    'Write your own WWII story from 1936 onward: pick any nation, research, produce and maneuver through focus trees that reshape history’s greatest conflict.',
  'ice-lakes':
    'Fish frozen lakes at your own pace: drill holes, pick tackle and weather the seasons in a serene ice-fishing simulator with real-world gear.',
  'imperator-rome':
    'Rule the Roman era your way: manage characters, loyalty and war exhaustions across a living map from Italy to India in this grand strategy of republics and empires.',
  impire:
    'Build and run your own dungeon: dig halls, summon imp minions, equip your demon overlord and raid the surface world—while keeping rival overlords in check.',
  'king-arthur-the-role-playing-wargame':
    'King Arthur returns as a grand RTS/RPG hybrid: command fantasy Britons, choose quests on a campaign map and wield powerful abilities in real-time battles.',
  'king-arthur-fallen-champions':
    'Battle rival warlords for a shattered Britannia: raise armies of myth and steel, quest for relics and settle scores in real-time tactical warfare.',
  'king-arthur-ii-the-role-playing-wargame':
    'Continue the Britannia saga: lead both dead heroes and living armies through a dark campaign of vengeance, blending RPG choices with large-scale real-time battles.',
  'knights-of-honor':
    'Rule medieval Europe as a knight-king: manage kingdoms in real time, marshal knights, clergy and merchants, and conquer a hundred provinces on a living map.',
  'knights-of-pen-and-paper-1-edition':
    'A retro RPG about players playing RPGs: pick your table, roll dice and grind through a loving parody of tabletop adventures.',
  'knights-of-pen-and-paper-2':
    'The sequel cranks the tabletop parody: new classes, more meta-gags and deeper party building as your party of players battles paper monsters.',
  'knights-of-pen-and-paper-2-free-edition':
    'The free edition of the tabletop parody RPG: sample the full party-building, dice-rolling humor without spending a coin.',
  'lego-skylines':
    'Build a LEGO city brick by brick: zone, road and decorate your own colorful miniature metropolis.',
  magicka:
    'Dump wizards into friendly-fire chaos: combine eight elements into wild spells, then watch your party blow itself up fighting Norse monsters—co-op comedy at its finest.',
  'magicka-2':
    'The friendly-fire wizardry returns: bend magics into absurd combos, betray your friends by accident and survive a campaign built on magical mayhem.',
  'majesty-2':
    'Being ruler means your heroes will not obey: place buildings, set bounties and trust greedy heroes to (maybe) save Ardania in this fantasy kingdom sim.',
  'majesty-2-collection':
    'The full Majesty 2 package: the base kingdom sim plus expansions of monsters, guilds and mischief, where indirect rule is the whole art.',
  'majesty-gold-hd':
    'The HD remaster of the indirect-rule classic: hire heroes who follow their own greed, place guilds and temples, and defend Ardania by economics, not orders.',
  'march-of-the-eagles':
    'Napoleonic Europe as a board game: take any of dozens of states, balance coalitions, trade and fronts in a tight grand-strategy take on the era.',
  millennia:
    'Guide a nation across ten eras of alternate history: pivot cultures, technologies and wars as every age rewrites what your civilization can become.',
  'necropolis-brutal-edition':
    'Descend a shifting brutalist dungeon: sprint, dodge and butcher monsters solo or with friends before the maze itself starves you out.',
  'premium-pool-arena':
    'Rack ’em up in a cozy pool hall sim: learn real billiard physics, enter tournaments and build your reputation one clean break at a time.',
  'prison-architect':
    'Your prison, your rules: design from cells to watchtowers, hire guards and doctors, and keep floods, brawls and riots from wrecking it all—inmates are always ready to escape.',
  'prison-architect-2':
    'Prisons go 3D: design across floors, set schedules and rules, and watch inmates form friendships and grudges—one slip can spark a full riot.',
  'race-arcade':
    'Top-down retro racing with personality: six vehicles from sports cars to UFOs, time trials and careers, nine-player races, or build your own tracks with the editor.',
  sengoku:
    'As a Japanese daimyo in the warring states, manage your clan, reward retainers, balance Shinto and Buddhism—and call on ninjas when needed—on the road to shogun.',
  'shadowrun-dragonfall-director-s-cut':
    'Cyberpunk Berlin where magic returned: lead a crew of shadowrunners through jobs and turn-based fights, unraveling a conspiracy of dragons reborn.',
  'shadowrun-hong-kong-extended-edition':
    'Neon glows over Hong Kong’s Free Enterprise Zone, hiding danger everywhere. As a shadowrunner, juggle gangs and corporations in turn-based combat while elite cops close in.',
  'shadowrun-returns':
    'A mysterious killer stalks Seattle’s shadows. Play a shadowrunner, chase the truth from slums to corporate towers with tech-and-magic turn-based tactics.',
  'star-trek-infinite':
    'Take the helm of the Federation, Klingons and more: unify the sector through diplomacy, espionage or fleet war, recruiting legends like Picard to rewrite galactic history.',
  stellaris:
    'Start from a single science ship: survey star systems, meet alien species and expand your borders, forging a galactic empire in a procedurally generated sea of stars.',
  'stranded-alien-dawn':
    'Crash-land on a lethal alien world: keep survivors fed and healthy, grow your camp into a fortress, and hold out against beasts, disease and brutal weather.',
  'surviving-mars-relaunched':
    'City-building on the red planet: from first landing and life support to welcoming colonists and balancing oxygen and power, keep your colony alive through dust storms.',
  'surviving-the-aftermath':
    'Rebuild civilization after the collapse: recruit specialists, run your colony, send expeditions into the wasteland, and live with every hard choice you make.',
  'sword-of-the-stars-complete-collection':
    'The classic space 4X complete collection: expand across a turn-based star map, research tech, design ships, and settle wars with Homeworld-style real-time 3D battles.',
  'sword-of-the-stars-ii-enhanced-edition':
    'The enslaved silicon Loa swarms return. Command morphing fleets, research alien tech between turn strategy and real-time engagements, and take revenge on your old masters.',
  'teleglitch-die-more-edition':
    'You are the last one alive in a research station. Every run is a new top-down map: scavenge parts, improvise weapons and escape before the ammo runs out—death is just a restart.',
  'the-kings-crusade':
    'Return to the Holy Land of 1189: march east as Richard the Lionheart or defend your homeland as Saladin, commanding hundreds of soldiers to rewrite crusade history.',
  'the-lamplighters-league':
    'A 1930s alternate world where a sinister church nears global rule. Recruit gifted rogues, sneak past guards in real time, then shift into turn-based combat.',
  'transport-fever-3':
    'From stagecoaches to jets and helicopters: plan rail, road, water and air lines with 300+ vehicles, weaving a transport web that makes towns thrive along your routes.',
  tyranny:
    'Kyros the Overlord has won, and you are his Archon of justice. Across a conquered land, reinforce the new order or quietly resist—every choice reshapes the world.',
  'vampire-the-masquerade-bloodlines-2':
    'An elder vampire wakes in modern Seattle after a century of slumber. Choose your clan, fuel disciplines with blood, hunt and investigate through courtly intrigue—never expose yourself.',
  'victoria-3':
    'From 1836 to 1936, steer a nation’s economy and politics: track the demands of every stratum, grow industry, trade worldwide and push reforms to rise among the great powers.',
  'victoria-i-complete':
    'Carry a nation from autocratic early 1800s to world power through diplomacy, war, industrialization and colonization—toward liberty, or into the abyss of absolutism?',
  'victoria-ii':
    'Paradox’s hardest social simulation, simulated down to every POP. Industrialize, reform and colonize through the 19th century while great powers close in.',
  'warlock-master-of-the-arcane':
    'Become the archmage of Ardania: research spells, summon armies and run city-states, conquering rivals by arms, diplomacy or magic—even ascending to godhood yourself.',
  'warlock-2-the-exiled':
    'The world shattered and you were exiled to the shards. Now lead your shapeshifting legions back into Ardania, master magic and borrow gods’ power to strike down those who banished you.',
}

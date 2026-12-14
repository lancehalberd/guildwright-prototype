// Codex Mechanics articles: the game's rules in one place, with the numbers read from the code so
// they can't drift. Text markup: [[stat:key]] links a stat by its label, [[stat:key|words]] and
// [[mech:key|words]] link with other words.
import {AILMENT_CHANCE, AILMENT_DECAY, BLEED_SECONDS, BURN_SECONDS, BURN_SHARE, CHILL_CAP, SHOCK_CAP, SLOW_LIMIT} from '../engine/ailments';
import {SPELL_DAMAGE} from '../engine/abilities';
import {DECORATION_TIER_LEAD} from '../engine/crafting';
import {HOLD_BASE, RARE_FOUND, VISIT_GAP, VISIT_SECONDS} from '../engine/peddler';
import {REFLECT_SHARE} from '../engine/rules';
import {BLOCK_CAP, EXPOSED_STEP, RESIST_CAP} from '../engine/stats';
import {ROOM_EXPOSED_MAX, ROOM_EXPOSED_STEP, WINDED_DECAY, WINDED_PAUSE} from '../action/sim';
import {ENDLESS_GROWTH, ENDLESS_PATTERN, ENDLESS_STEP} from '../data/quests';
import {TRIAL_MONSTER, TRIAL_PREMIUM, TRIAL_STEP} from '../data/modifiers';

// `rift`: shown only in Rift Walk worlds (a prestige mechanic stays a surprise until then).
export interface Article {key: string, title: string, body: string[], rift?: boolean}
const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;

export const articles: Article[] = [
    {key: 'strain', title: 'Winded and Exposed', rift: true, body: [
        `In Rift Walk rooms, toughness alone can't outlast a fight: a hero who keeps getting touched by bullets, zones and lunges wears down, however much armor, regeneration or avoidance they have. Dodging is what keeps them fresh.`,
        `Winded: every bit of life or ward recovered winds the hero by its share of max HP plus max ward. Winded cuts all recovery by that much (regeneration, leech, life on hit, ward on dodge and block, HP lost as ward and the rest) and caps it at what's left of the pool each second, so at 90% Winded at most 10% of the pool comes back a second. It falls ${pct(WINDED_DECAY)} a second once ${WINDED_PAUSE * 1000} ms pass without a touch, so a hero who weaves through bullets regenerates ${pct(WINDED_DECAY)} of the pool a second freely. Healing past full doesn't count. The amber ring around the hero shows it.`,
        `Exposed works differently in a Rift Walk room than in the auto-battle: every touch adds a stack (up to ${ROOM_EXPOSED_MAX}), even if it was evaded, dodged or blocked. Each stack multiplies the chance to evade (from [[stat:evasion]]), dodge chance and [[stat:blockChance|block chance]] by ×${ROOM_EXPOSED_STEP}, so at ${ROOM_EXPOSED_MAX} stacks they're down to ${pct(Math.pow(ROOM_EXPOSED_STEP, ROOM_EXPOSED_MAX))}. Clear of touches, 1 stack falls away after a second, 2 more the next second, then 3, and so on, so a few clean seconds clear even a full set; a touch starts that count over. The red pips under the hero show them.`,
        `Armor and resistances are never cut. Standing in a lingering zone counts as one touch, when you step in; burns and other damage over time don't count.`,
    ]},
    {key: 'fame', title: 'Fame', body: [
        `Fame is the guild's reputation. It is never spent: reaching a fame total is what opens new quests, guild expansions and stronger applicants with bigger ambitions.`,
        `Common sources of fame:`,
        `• Trophies: every new tier earns fame once. Trophies come from clearing quests (and clearing them with more modifiers), pushing endless depths and leveling each class (see [[mech:trophies|Trophies]]).`,
        `• Retiring heroes: fulfilled ambitions pay fame, more for completing more of the set (see [[mech:ambitions|Ambitions and retiring]]).`,
        `• Contracts: most pay fame when they are done.`,
        `• Raids: fame once for each new record of 10% of a boss's life, and the first kill raises Raidbreaker's Banner a tier (see [[mech:raids|Raids]]).`,
        `• Guild upgrades: unlocking a slot earns a little fame once (5, 10, 20, then 50 per kind of slot), and so does each extra applicant slot.`,
    ]},
    {key: 'core', title: 'Core stats', body: [
        `Every class grows [[stat:str]], [[stat:dex]] and [[stat:int]] each level by its growth, and gear adds more.`,
        `Str: +3 [[stat:maxHealth|max HP]] each, and a wider damage roll. Hits roll from 85% to 115% of their damage; each Str raises the low end by 1% and the high end by 2%.`,
        `Dex: +1 [[stat:evasion]] and +2 [[stat:accuracy]] each. More accuracy lands more of each attack's [[mech:attacks|chain of hits]].`,
        `Int: +2 [[stat:ward|max ward]] and +1% [[stat:critChance]] each, with no cap (see [[mech:crits|Critical hits]]).`,
        `Flat damage: a class's primary stat is the one it grows fastest. Half of it is added to every hit as physical damage. A class that grows two or three stats fastest uses half their average. Martial arts adds all of it instead of half.`,
    ]},
    {key: 'attacks', title: 'Attacks and hits', body: [
        `Each attack is a chain of hits. Hit 1 lands with chance equal to the attacker's hit rating, hit 2 with half of it, hit 3 with a third, and the chain stops at the first miss.`,
        `Hit rating is √([[stat:accuracy]] / [[stat:evasion]]) − 0.2. Equal accuracy and evasion give 80%; 1.44× the evasion never misses the first hit; it has no cap, so more accuracy keeps adding hits.`,
        `Monster spells are the exception: they always land exactly once (see [[mech:spells|Spells]]).`,
        `Exposed: each whole attack a target dodges in a row lowers its evasion by ×${EXPOSED_STEP} against every later attack until a hit lands, so nobody dodges forever.`,
        `[[stat:attackSpeed|Attack speed]] sets how often each fighter attacks. [[mech:ailments|Chill]] and snare slow it, together never past ${pct(SLOW_LIMIT)}.`,
    ]},
    {key: 'crits', title: 'Critical hits', body: [
        `Each landed hit rolls for a crit. Crit level n succeeds with [[stat:critChance]] / n, so chance past 100% keeps adding levels and is never wasted.`,
        `Each crit level adds 50% damage plus your [[stat:critMultiplier]]: 1.5× at one level, 2× at two, and so on.`,
    ]},
    {key: 'damage', title: 'Damage types and armor', body: [
        `Damage is physical, fire, cold or lightning. A class's primary stat adds physical damage to every hit (see [[mech:core|Core stats]]).`,
        `[[stat:armor|Armor]] only reduces physical damage, and works against big hits less than small ones: a hit is halved for every half of its damage the armor has. With a 100 damage hit, 50 armor takes it to 50, 100 armor to 25.`,
        `Increased damage adds up; more damage and less damage taken multiply. A hit under 1 deals 1 with that much chance, else 0.`,
    ]},
    {key: 'defense', title: 'Resistances, block and dodge', body: [
        `Resistances reduce fire, cold and lightning damage. They cap at ${pct(RESIST_CAP)}, raised by max resistance.`,
        `[[stat:blockChance|Block]] stops a whole hit. It caps at ${pct(BLOCK_CAP)}, raised by [[stat:maxBlockChance]].`,
        `[[stat:dodgeChance|Dodge]] is rolled after a hit lands and avoids it entirely, separate from evasion.`,
        `Ward soaks damage before life (see [[mech:ward|Ward]]).`,
    ]},
    {key: 'ailments', title: 'Ailments', body: [
        `Every hit that lands rolls once per element it carries, at ${pct(AILMENT_CHANCE)} plus your chance for that ailment, however much of the hit the element is.`,
        `Burn (fire): deals ${pct(BURN_SHARE)} of the hit's fire damage each second for ${BURN_SECONDS} seconds. Only the strongest burn ticks.`,
        `Chill (cold): slows attacks, up to ${pct(CHILL_CAP)}. Shock (lightning): raises damage taken, up to ${pct(SHOCK_CAP)}. Both grow with the hit's damage against the target's life and wear off at ${pct(AILMENT_DECAY)} a second.`,
        `Monsters also bleed (damage over ${BLEED_SECONDS} seconds), weaken (less damage dealt), snare (slower), blind (less accuracy), sunder (less armor) and gale (less evasion). Each caps at 50%.`,
        `[[stat:ailmentEffect]], [[stat:increasedAilmentChance]] and [[stat:increasedAilmentLimits]] strengthen yours; [[stat:reducedAilmentEffectTaken]] and [[stat:avoidAilmentChance]] protect against theirs.`,
    ]},
    {key: 'life', title: 'Life, regen and rest', body: [
        `[[stat:maxHealth|Max HP]] grows with level and Str. [[stat:lifeRegen|Regen]] heals every second, [[stat:lifeLeech|leech]] heals a share of damage dealt, and [[stat:lifeOnHit|life on hit]] heals per hit landed.`,
        `Leech falls off when it comes fast. Each second, leech up to 10% of max HP + max ward heals in full, the next 10% at half, the next at a quarter, and so on: each further 10% takes twice as much leech as the one before. Regen, life on hit and ward gains don't fall off.`,
        `Between encounters heroes rest back to full; more regen makes rests shorter. A defeated hero recovers at the guild, or pays gold to recover at once, and auto recover can spend gold on it for them.`,
    ]},
    {key: 'ward', title: 'Ward', body: [
        `[[stat:ward|Ward]] is a shield taken before life. It returns to full at the start of each encounter.`,
        `Some gear restores it on dodge or block, or turns life lost into ward. Spellward turns healing past full into ward.`,
    ]},
    {key: 'levels', title: 'Levels and XP', body: [
        `Heroes earn XP from quests near their level; the quest panel shows the rate for the selected hero. Each level adds the class's growth to Str, Dex and Int.`,
        `Gear needs a level set by its strongest base material: 3 levels per power up to P5 (level 13), 4 per power to P10 (level 33), then 5 per power.`,
    ]},
    {key: 'crafting', title: 'Crafting and decorations', body: [
        `An item is made from base materials, which set its type's main stats, plus decorations, which add on top of the base caps. Two-handed weapons get larger values.`,
        `Decorations can be at most ${DECORATION_TIER_LEAD} tiers above the strongest base material. Salvaging an item returns some of its materials for gold.`,
        `Premium materials (a rare drop) give more of every stat as a base, decoration or worn directly: +100% below power 2, then 10 points less every 2 powers (+90% at 2 to 3, +80% at 4 to 5, down to +30% at 14 to 15 and +20% from power 16 on). Their base caps are 20% higher at every power.`,
    ]},
    {key: 'modifiers', title: 'Quest modifiers', body: [
        `Modifiers make a quest harder for better rewards and combine freely. Each hero picks their own, and changes apply from their next run. Unlocks are shared by the guild.`,
        `Taking a contract turns on exactly the contract's modifiers.`,
    ]},
    {key: 'endless', title: 'Endless and trials', body: [
        `Each quest's endless mode repeats its encounters in a ${ENDLESS_PATTERN.join('')} pattern with no rewards. Monsters grow ${pct(ENDLESS_GROWTH)} of the opening difficulty every encounter and ${ENDLESS_STEP}× every ${ENDLESS_PATTERN.length}, until the hero falls or is recalled.`,
        `Trials: each level adds +${pct(TRIAL_MONSTER)} monster life and damage and +${pct(TRIAL_PREMIUM)} premium drop chance. One more level opens for every ${TRIAL_STEP} endless encounters the guild clears there.`,
    ]},
    {key: 'rules', title: 'Area rules', body: [
        `Some quests, modifiers and bosses add area rules that change how a fight works. Reflection sends ${pct(REFLECT_SHARE)} of each hit you land back at you, after the monster's armor and resistances; your own evasion, block, armor and resistances then apply.`,
    ]},
    {key: 'ambitions', title: 'Ambitions and retiring', body: [
        `Each applicant brings three ambitions. Fulfilled ambitions pay fame when the hero retires, more for completing more of the set (×1, ×1.5, ×2.5). More guild fame brings stronger applicants with bigger ambitions.`,
        `Applicants roll rare bonuses for each tier their class sits below the applicant's tier. Curses can come with them.`,
    ]},
    {key: 'trophies', title: 'Trophies', body: [
        `Trophies come from clearing quests, pushing endless depths, defeating raid bosses and leveling each class. Each is upgraded through Bronze, Silver, Gold and Platinum and gives its bonus while it sits in a slot. Endless banners hang beneath the slots and always count.`,
    ]},
    {key: 'spells', title: 'Spells', body: [
        `Some monster abilities are spells rather than attacks. A quest's encounter list marks them: "spell: always hits once" for a spell that deals damage, "spell: always lands" for one that only curses.`,
        `An attack rolls accuracy against evasion and can chain several hits (see [[mech:attacks|Attacks and hits]]). A spell skips both: it can't be evaded, and it never chains, so it always lands exactly once. To make up for the missing chain it hits about ${pct(SPELL_DAMAGE - 1)} harder than an attack of the same size, and the number shown for it already includes that.`,
        `[[stat:blockChance|Block]] and [[stat:dodgeChance|dodge]] still work against spells, armor still reduces their physical part, and [[mech:defense|resistances]] are the main defense against their elements. A spell that lands rolls for [[mech:ailments|ailments]] like any hit, and [[stat:avoidAilmentChance]] still protects against the curses of spells that only curse.`,
        `Spells don't count toward Exposed: they neither lower a hero's evasion streak nor reset it. Raid bosses' spells follow the same rules. One exception: Foresight (Oracle's Eye) also turns aside a spell when it is the monster's first move.`,
    ]},
    {key: 'merchants', title: 'Merchant and peddler', body: [
        `The merchant gives each member their own stock, scaled to their level and leaning on their class's stats. A bought item is replaced a moment later.`,
        `The travelling peddler stays ${VISIT_SECONDS / 60} minutes or until sold out, and returns ${VISIT_GAP[0] / 60} to ${VISIT_GAP[1] / 60} minutes of play later. It sells one of each material from unlocked quests, found or not. Materials found fewer than ${RARE_FOUND} times cost 50% more. Holding an offer keeps it for the next visit, alongside its full new stock; it costs ${HOLD_BASE} gold, doubling for each one after; releasing is free.`,
    ]},
    {key: 'raids', title: 'Raids', body: [
        `A raid boss is fought by a party, with the rest of the roster waiting in a queue. The boss attacks the hero at the front; a defeated hero recovers at the usual speed with no auto recover or Recover now, then goes to the back of the queue.`,
        `The party is set when the fight starts and everyone begins at full life. Retreating leaves every participant at 10% life. Each kill pays gold and one unique from the boss's pool, then the boss leaves for a while. Raids give no XP.`,
        `Fame is paid once for each new record of 10% of the boss's life, and the first kill raises Raidbreaker's Banner a tier.`,
    ]},
];

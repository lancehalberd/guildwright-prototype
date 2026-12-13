// The Codex: a reference for every class, stat, material, item, monster, quest, raid and rule,
// filling in as the guild discovers things (engine/codex.ts). Names elsewhere in the UI link here
// through codexLink(); entries link to each other and back out to the game.
import {ambitionTierNames} from '../engine/ambitions';
import {itemTypeOrder, itemTypes} from '../data/items';
import {isPremium, materialOrder, materials, premiumKey, roleLabel} from '../data/materials';
import {bonusDefs, bonusText as rareBonusText, curseText, passives, type BonusKey, type PassiveKey} from '../data/passives';
import {classes, monsters, questOrder, quests, unlockQuestNames} from '../data/quests';
import {raidList, raids} from '../data/raids';
import {signatures} from '../data/signatures';
import {formatStats, statDefs} from '../data/stats';
import {tierNames as trophyTiers, trophyBonusText, trophyList} from '../data/trophies';
import {uniqueList, uniques} from '../data/uniques';
import {classStatus, materialStatus, monsterHomes, monsterStatus, questStatus, raidStatus, uniqueStatus, type Discovery} from '../engine/codex';
import {raidBossStats, raidTimeLimit} from '../engine/raids';
import {getQuestProgress, isQuestUnlocked} from '../engine/state';
import type {QuestDef, StatKey, Tier} from '../engine/types';
import {h} from './dom';
import {classIcon, itemTypeArt, materialIcon, monsterIcon, uniqueArtUrl} from './icons';
import {monsterArtUrl} from './monsterArt';
import {articles} from './codexMechanics';
import {heroLook, heroPortrait, portraitUrl, heroSpriteUrl} from './portraits';
import {areaRules, bonusText as rewardBonusText, growthText, modifierPenaltyText, monsterRow, suitsLine, typeFacts, typeLeans, type Ctx, type PanelKey} from './panels';

export type CodexSection = 'mechanics' | 'stats' | 'classes' | 'bonuses' | 'materials' | 'items' | 'uniques' | 'monsters' | 'bosses' | 'quests' | 'modifiers' | 'raids' | 'trophies';
export interface CodexUi {section: CodexSection, entry?: string | null, back: string[], query: string, returnTo?: PanelKey | null}

const SECTIONS: {key: CodexSection, name: string}[] = [
    {key: 'mechanics', name: 'Mechanics'}, {key: 'stats', name: 'Stats'}, {key: 'classes', name: 'Classes'},
    {key: 'bonuses', name: 'Rare bonuses'}, {key: 'materials', name: 'Materials'},
    {key: 'items', name: 'Item types'}, {key: 'uniques', name: 'Uniques'}, {key: 'monsters', name: 'Monsters'},
    {key: 'bosses', name: 'Bosses'}, {key: 'quests', name: 'Quests'}, {key: 'modifiers', name: 'Modifiers'},
    {key: 'raids', name: 'Raids'}, {key: 'trophies', name: 'Trophies'},
];
const tierWord: Record<Tier, string> = {C: 'common', U: 'uncommon', R: 'rare', M: 'mythic'};

interface Entry {
    id: string
    name: string
    status: Discovery
    hint?: string
    icon?: () => Node | null
    // Extra words search matches, besides the name.
    words?: string
}

// ---------------- Opening and links ----------------

export function openCodex(ctx: Ctx, id?: string) {
    // Core passives live on their class pages.
    if (id?.startsWith('passives:')) {
        const pk = id.slice(9);
        const cls = Object.values(classes).find(c => c.passiveKey === pk);
        id = cls ? `classes:${cls.key}` : undefined;
    }
    const cx = ctx.ui.codex ??= {section: 'mechanics', back: [], query: ''};
    if (ctx.ui.panel?.kind !== 'codex') { cx.returnTo = ctx.ui.panel; cx.back = []; }
    else if (id && cx.entry && cx.entry !== id) cx.back.push(cx.entry);
    if (id) {
        cx.entry = id;
        const section = id.split(':')[0] as CodexSection;
        // A boss opened from the bosses list keeps that list beside it.
        if (!(section === 'monsters' && cx.section === 'bosses')) cx.section = section;
        cx.query = '';
    }
    ctx.ui.panel = {kind: 'codex'};
    ctx.refresh();
}

// A name that opens its Codex entry.
export function codexLink(ctx: Ctx, id: string, label: string | Node, cls = ''): HTMLElement {
    return h('button', {class: 'cxlink' + (cls ? ' ' + cls : ''), type: 'button', title: 'Open in the Codex',
        onclick: (e: MouseEvent) => { e.stopPropagation(); openCodex(ctx, id); }}, label);
}
export const statEntry = (key: StatKey) => `stats:${key}`;

// Text with [[kind:key]] or [[kind:key|words]] links.
function rich(ctx: Ctx, text: string): (Node | string)[] {
    const out: (Node | string)[] = [];
    const re = /\[\[(\w+):(\w+)(?:\|([^\]]+))?\]\]/g;
    let at = 0;
    for (const m of text.matchAll(re)) {
        out.push(text.slice(at, m.index));
        const [, kind, key, words] = m;
        const label = words ?? (kind === 'stat' ? statDefs[key as StatKey]?.label ?? key : key);
        out.push(codexLink(ctx, `${kind === 'stat' ? 'stats' : kind === 'mech' ? 'mechanics' : kind}:${key}`, label));
        at = m.index! + m[0].length;
    }
    out.push(text.slice(at));
    return out;
}

// One name for each look a class has art for, female first.
function classLooks(key: string): string[] {
    const names = classes[key].names ?? [];
    return (['female', 'male'] as const).map(look => names.find(n => heroLook({name: n}) === look)).filter(Boolean) as string[];
}
// The class's two HUD portraits side by side, or its icon when it has no art.
function classPair(key: string): Node {
    const faces = classLooks(key).map(n => heroPortrait({name: n, classKey: key}, 'cx-face')).filter(Boolean) as HTMLElement[];
    return faces.length ? h('span', {class: 'cx-pair'}, ...faces) : classIcon(key);
}

// ---------------- Entries ----------------

const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s;
const plainMaterials = () => materialOrder.filter(k => !isPremium(k));
const modifierKeys = () => [...new Set(questOrder.flatMap(q => quests[q].modifiers.map(m => m.key)))];
const modifierDef = (key: string) => questOrder.map(q => quests[q].modifiers.find(m => m.key === key)).find(Boolean)!;
function bossKeys(): string[] {
    const out: string[] = [];
    for (const q of questOrder) {
        const quest = quests[q];
        const last = quest.encounters[quest.encounters.length - 1];
        if (last?.tier === 'R' && last.monsters[0]) out.push(last.monsters[0]);
        if (quest.boss) out.push(quest.boss.monster);
        const rite = quest.modifiers.find(m => m.rite)?.rite;
        if (rite) out.push(rite.boss);
    }
    for (const r of raidList) out.push(r.boss);
    return [...new Set(out)];
}

// Where something lives, named only when the player can already go there.
function questPlace(ctx: Ctx, questKeys: string[]): string {
    const open = questKeys.filter(q => isQuestUnlocked(ctx.state, q));
    if (open.length) return open.map(q => quests[q].name).join(', ');
    return questKeys.length ? 'a quest not yet open' : 'somewhere unknown';
}
function materialQuests(key: string): string[] {
    return questOrder.filter(q => {
        const quest = quests[q];
        return (['C', 'U', 'R', 'M'] as Tier[]).some(t => quest.pools[t].some(e => e.material === key)) || quest.boss?.legendary === key
            || quest.modifiers.some(m => m.rite?.pool.some(e => e.material === key));
    });
}

function entries(ctx: Ctx, section: CodexSection): Entry[] {
    const {state} = ctx;
    switch (section) {
        case 'mechanics': return articles.filter(a => !a.rift || state.riftWalk).map(a => ({id: `mechanics:${a.key}`, name: a.title, status: 'known', words: a.body.join(' ')}));
        case 'stats': return Object.values(statDefs).map(d => ({id: `stats:${d.key}`, name: cap(d.label), status: 'known', words: d.description}));
        case 'classes': return Object.values(classes).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name)).map(c => ({
            id: `classes:${c.key}`, name: c.name, status: classStatus(state, c.key), hint: 'Appears among applicants', icon: () => classPair(c.key),
            words: c.passiveKey ? `${passives[c.passiveKey as PassiveKey].name} ${passives[c.passiveKey as PassiveKey].text(1, !!state.riftWalk)}` : c.passive?.name}));
        case 'bonuses': return (Object.entries(bonusDefs) as [BonusKey, {label: string}][]).map(([k, d]) => ({id: `bonuses:${k}`, name: cap(d.label), status: 'known'}));
        case 'materials': return plainMaterials().map(k => {
            const m = materials[k];
            const status = materialStatus(state, k) === 'unknown' && materialStatus(state, premiumKey(k)) !== 'unknown' ? 'seen' : materialStatus(state, k);
            return {id: `materials:${k}`, name: m.name, status, hint: `Drops in ${questPlace(ctx, materialQuests(k))}`, icon: () => materialIcon(k), words: m.description};
        });
        case 'items': return itemTypeOrder.map(k => ({id: `items:${k}`, name: itemTypes[k].name, status: 'known', icon: () => itemTypeArt(k)}));
        case 'uniques': return uniqueList.map(u => ({id: `uniques:${u.key}`, name: u.name, status: uniqueStatus(state, u.key),
            hint: `Dropped by ${u.raid && raidStatus(state, u.raid) !== 'unknown' ? raids[u.raid].name : 'a raid boss'}`, icon: () => itemTypeArt(u.itemType), words: u.lore}));
        case 'monsters': case 'bosses': return (section === 'bosses' ? bossKeys() : Object.keys(monsters)).map(k => {
            const homes = monsterHomes(k);
            const place = homes.raids.length ? (raidStatus(state, homes.raids[0]) !== 'unknown' ? `Leads the ${raids[homes.raids[0]].name} raid` : 'Leads a raid')
                : homes.summoners.length && !homes.quests.length ? 'Called into the fight by a boss' : `Lurks in ${questPlace(ctx, homes.quests)}`;
            return {id: `monsters:${k}`, name: monsters[k].name, status: monsterStatus(state, k), hint: place, icon: () => monsterIcon(k)};
        });
        case 'quests': return questOrder.map(k => ({id: `quests:${k}`, name: quests[k].name, status: questStatus(state, k),
            hint: unlockQuestNames(quests[k]) ? `Opens after clearing ${unlockQuestNames(quests[k])}` : 'Opens with more fame', words: quests[k].description}));
        case 'modifiers': return modifierKeys().map(k => ({id: `modifiers:${k}`, name: modifierDef(k).name, status: 'known'}));
        case 'raids': return raidList.map(r => ({id: `raids:${r.key}`, name: r.name, status: raidStatus(state, r.key),
            hint: r.unlockAchievement ? 'Opens when something far greater than a hero is filled' : `Opens after clearing ${r.unlock.map(q => quests[q].name).join(', ')}`}));
        // Only trophies the guild has earned show: names and goals would spoil classes and quests.
        case 'trophies': return trophyList.map(t => ({id: `trophies:${t.key}`, name: t.name, status: (state.trophies?.[t.key] ?? -1) >= 0 ? 'known' : 'unknown',
            hint: t.kind === 'class' ? 'Earned by raising a hero of some class' : t.kind === 'endless' ? 'Earned by pushing endless depths' : 'Earned by clearing a quest'}));
    }
}

const discovered = (e: Entry) => e.status !== 'unknown';

// Sections with entries found since the Codex last showed them.
export function codexNews(ctx: Ctx): CodexSection[] {
    const viewed = (ctx.state.codex ??= {}).viewed ??= {};
    return SECTIONS.filter(s => {
        const found = entries(ctx, s.key).filter(discovered).length;
        // A section's first count is its baseline: only finds after it get a dot.
        viewed[s.key] ??= found;
        return found > viewed[s.key];
    }).map(s => s.key);
}

// ---------------- Entry pages ----------------

function para(...parts: (Node | string | null)[]): HTMLElement { return h('p', {class: 'cx-p'}, ...parts); }
function facts(rows: [string, Node | string | null | undefined][]): HTMLElement {
    return h('div', {class: 'cx-facts'}, ...rows.filter(r => r[1] !== null && r[1] !== undefined && r[1] !== '').flatMap(([k, v]) => [h('span', {class: 'muted'}, k), h('span', null, v as Node | string)]));
}
function linkList(ctx: Ctx, items: [string, string][]): HTMLElement {
    const out = h('span', {class: 'cx-links'});
    items.forEach(([id, name], i) => { if (i) out.append(', '); out.append(codexLink(ctx, id, name)); });
    return out;
}
function goButton(label: string, onclick: () => void): HTMLElement {
    return h('button', {class: 'btn small', onclick}, label);
}

function renderEntry(ctx: Ctx, id: string, status: Discovery, hint?: string): Node[] {
    const [kind, key] = id.split(':') as [string, string];
    const {state} = ctx;
    if (status === 'unknown') return [para(h('span', {class: 'muted'}, 'Not discovered yet. ' + (hint ?? '') + '.'))];
    switch (kind) {
        case 'mechanics': {
            const a = articles.find(x => x.key === key)!;
            return a.body.map(t => para(...rich(ctx, t)));
        }
        case 'stats': {
            const d = statDefs[key as StatKey];
            const growers = d.group === 'core' && ['str', 'dex', 'int'].includes(key)
                ? Object.values(classes).filter(c => !c.hidden && c.growth[key as 'str'] >= 2 && classStatus(state, c.key) !== 'unknown') : [];
            const sources = plainMaterials().filter(m => materialStatus(state, m) === 'known').map(m => materials[m]).filter(m =>
                Object.values(m.base ?? {}).some(b => b && key in (b.stats ?? {})) || Object.values(m.decoration ?? {}).some(dec => dec && key in dec))
                .sort((a, b) => b.power - a.power).slice(0, 16);
            return [
                para(d.description),
                growers.length ? para('Grown most by ', linkList(ctx, growers.map(c => [`classes:${c.key}`, c.name])), '.') : null,
                h('h4', null, 'Sources found'),
                sources.length ? para(linkList(ctx, sources.map(m => [`materials:${m.key}`, m.name]))) : para(h('span', {class: 'muted'}, 'No material you have found gives it yet.')),
            ].filter(Boolean) as Node[];
        }
        case 'classes': {
            const c = classes[key];
            const looks = classLooks(key);
            // One row per look, so the portraits and sprites line up.
            const art = h('div', {class: 'cx-looks'}, ...looks.map(n => {
                const p = portraitUrl({name: n, classKey: key}), sp = heroSpriteUrl({name: n, classKey: key});
                return h('div', {class: 'cx-art'}, p ? h('img', {class: 'cx-portrait', src: p, alt: ''}) : null, sp ? h('img', {class: 'cx-sprite', src: sp, alt: ''}) : null);
            }));
            const pk = c.passiveKey as PassiveKey | undefined;
            const count = state.adventurers.filter(a => a.classKey === key).length;
            return [
                art,
                para(c.description),
                facts([
                    ['Tier', `${ambitionTierNames[c.tier] ?? c.tier}: applicants of this tier and up can bring it`],
                    ['Growth', growthText(key) + ' per level'],
                    ['Suits', (() => { const el = suitsLine(key); el.firstChild?.remove(); return el; })()],
                    ['In the guild', count ? `${count} hero${count > 1 ? 'es' : ''}` : status === 'known' ? 'None now' : 'Never hired'],
                ]),
                h('h4', null, `Core passive: ${pk ? passives[pk].name : c.passive.name}`),
                pk ? para(passives[pk].text(1, !!ctx.state.riftWalk)) : para(c.passive.description),
                pk ? para(h('span', {class: 'muted small'}, 'Shown at level 1. Higher passive levels and increased core passive effect scale the numbers.')) : null,
            ].filter(Boolean) as Node[];
        }
        case 'bonuses': {
            const k = key as BonusKey;
            return [facts([['Each stack', rareBonusText({[k]: 1}).join(', ')], ['Each curse', curseText({[k]: 1}).join(', ')], ['Roll weight', String((bonusDefs[k] as {weight: number}).weight)]]),
                para(...rich(ctx, 'Rare bonuses come with applicants; see [[mech:ambitions|Ambitions and retiring]].'))];
        }
        case 'materials': {
            const m = materials[key];
            const where = materialQuests(key).filter(q => isQuestUnlocked(state, q));
            const found = state.obtained[key] ?? 0, foundP = state.obtained[premiumKey(key)] ?? 0;
            const roles = [...new Set(Object.values(m.base ?? {}).map(b => b?.role && roleLabel[b.role]).filter(Boolean))] as string[];
            const sig = m.equip?.signature ? signatures[m.equip.signature] : undefined;
            return [
                h('div', {class: 'cx-art'}, materialIcon(key, 'cx-icon')),
                status === 'known' && m.description ? para(m.description) : null,
                facts([
                    ['Power', `P${m.power}`],
                    ['Roles', status === 'known' ? roles.join(', ') || 'Decoration only' : null],
                    ['Drops in', where.length ? linkList(ctx, where.map(q => [`quests:${q}`, quests[q].name])) : 'a quest not yet open'],
                    ['Found', status === 'known' ? `${found}${foundP ? `, ${foundP} premium` : ''}` : null],
                ]),
                sig ? para(h('strong', null, sig.name + '. '), sig.text) : null,
                status === 'known' ? h('div', {class: 'row'}, goButton('Every use', () => { ctx.ui.materialDetail = key; ctx.refresh(); })) : null,
            ].filter(Boolean) as Node[];
        }
        case 'items': {
            const t = itemTypes[key as keyof typeof itemTypes];
            return [h('div', {class: 'cx-art'}, itemTypeArt(t.key, 'cx-icon')), para(typeFacts(t).join(' · ')), para(typeLeans(t))];
        }
        case 'uniques': {
            const u = uniques[key];
            const art = uniqueArtUrl(key);
            const rolls = Object.entries(u.rolls ?? {}).map(([s, r]) => `${formatStats({[s]: (r as number[])[0]})} to ${formatStats({[s]: (r as number[])[1]})}`);
            return [
                h('div', {class: 'cx-art'}, art ? h('img', {class: 'cx-icon', src: art, alt: ''}) : itemTypeArt(u.itemType, 'cx-icon')),
                para(h('em', null, u.lore)),
                facts([['Type', itemTypes[u.itemType].name], ['Power', `P${u.power}`], ['Stats', formatStats(u.stats)], ['Rolls', rolls.join(' · ') || null],
                    ['Decorations', String(u.decorations ?? 0)], ['From', u.raid ? codexLink(ctx, `raids:${u.raid}`, raids[u.raid].name) : null]]),
            ];
        }
        case 'monsters': return monsterPage(ctx, key, status);
        case 'quests': return questPage(ctx, key, status);
        case 'modifiers': {
            const def = modifierDef(key);
            const offered = questOrder.filter(q => quests[q].modifiers.some(m => m.key === key) && isQuestUnlocked(state, q));
            const unlock = def.unlock.kind === 'firstClear' ? 'A full clear of the quest' : def.unlock.kind === 'clearWith' ? `A full clear with ${def.unlock.count} modifier${def.unlock.count > 1 ? 's' : ''} on` : 'Holding the rite keys';
            return [facts([['Makes it harder', modifierPenaltyText(def)], ['Rewards', rewardBonusText(def.bonuses)], ['Unlocks with', unlock],
                ['Offered by', offered.length ? linkList(ctx, offered.map(q => [`quests:${q}`, quests[q].name])) : 'no open quest yet']]),
                para(...rich(ctx, 'See [[mech:modifiers|Quest modifiers]].'))];
        }
        case 'raids': {
            const r = raids[key];
            const rs = state.raids?.[key];
            const pool = r.pool.map(u => uniqueStatus(state, u) === 'known' ? codexLink(ctx, `uniques:${u}`, uniques[u].name) : h('span', {class: 'muted'}, '???'));
            const poolEl = h('span', null); pool.forEach((p, i) => { if (i) poolEl.append(', '); poolEl.append(p); });
            return [
                para(`${r.name}, ${r.title}.`),
                facts([['Boss', codexLink(ctx, `monsters:${r.boss}`, monsters[r.boss].name)], ['Party', `${r.party} at a time`], ['Time limit', `${raidTimeLimit(ctx.state, r) / 60} minutes`],
                    ['Away after a kill', `${r.cooldown / 60} minutes`], ['Abilities', r.abilities.map(a => a.name).join(', ')], ['Uniques', r.pool.length ? poolEl : 'None'],
                    ['Record', rs ? `${Math.round((rs.best ?? 0) * 100)}% of its life · ${rs.kills ?? 0} kill${rs.kills === 1 ? '' : 's'}` : 'Not challenged']]),
                h('div', {class: 'row'}, goButton('Open raid', () => { ctx.ui.panel = {kind: 'raid', key}; ctx.refresh(); })),
                para(...rich(ctx, 'See [[mech:raids|Raids]].')),
            ];
        }
        case 'trophies': {
            const t = trophyList.find(x => x.key === key)!;
            const tier = state.trophies?.[key] ?? -1;
            return [
                para(`Progress: ${t.value(state)}`),
                h('div', {class: 'cx-tiers'}, ...t.tiers.map((tr, i) => h('div', {class: 'cx-tier' + (i <= tier ? ' done' : '')},
                    h('strong', null, (t.tierNames ?? trophyTiers)[i] + ' '), h('span', null, t.goal(tr.target) + '. '), h('span', {class: 'muted'}, trophyBonusText(tr.bonus) + ` · ${tr.fame} fame`)))),
            ];
        }
    }
    return [];
}

function monsterPage(ctx: Ctx, key: string, status: Discovery): Node[] {
    const {state} = ctx;
    const art = monsterArtUrl(key);
    const homes = monsterHomes(key);
    const openQuests = homes.quests.filter(q => isQuestUnlocked(state, q));
    const raidKey = homes.raids[0];
    // Its numbers at its first appearance, as the quest panel shows them there (with its art). Like the
    // quest panel, they show as soon as it has been seen, so the Codex can help against it before a win.
    const at = !raidKey ? firstAppearance(key) : undefined;
    const out: Node[] = [
        at ? null : h('div', {class: 'cx-art'}, art ? h('img', {class: 'cx-monster', src: art, alt: ''}) : monsterIcon(key, 'cx-icon')),
        facts([
            ['Found in', openQuests.length ? linkList(ctx, openQuests.map(q => [`quests:${q}`, quests[q].name])) : null],
            ['Raid', raidKey ? codexLink(ctx, `raids:${raidKey}`, raids[raidKey].name) : null],
            ['Called by', homes.summoners.length ? linkList(ctx, homes.summoners.map(s => [`monsters:${s}`, monsters[s].name])) : null],
            ['Status', status === 'known' ? 'Defeated' : 'Seen, not yet defeated'],
        ]),
    ].filter(Boolean) as Node[];
    if (raidKey) {
        const s = raidBossStats(raids[raidKey]);
        out.push(para(`Life ${Math.round(s.hp).toLocaleString('en-US')} · ${Math.round(s.attacksPerSecond * 100) / 100} attacks/s.`));
        return out;
    }
    if (at) out.push(h('div', {class: 'list'}, monsterRow(ctx, at.quest, at.index, undefined, key, at.mods, 96)), para(h('span', {class: 'muted small'}, `At ${at.quest.name}, encounter ${at.index + 1}.`)));
    return out;
}
function firstAppearance(key: string): {quest: QuestDef, index: number, mods: string[]} | undefined {
    for (const q of questOrder) {
        const quest = quests[q];
        const i = quest.encounters.findIndex(e => e.monsters.includes(key));
        if (i >= 0) return {quest, index: i, mods: []};
        if (quest.boss?.monster === key) return {quest, index: quest.encounters.length - 1, mods: []};
        const riteDef = quest.modifiers.find(m => m.rite);
        if (riteDef?.rite?.boss === key) return {quest, index: quest.encounters.length - 1, mods: [riteDef.key]};
    }
    const summoner = Object.values(monsters).find(m => m.summon?.monster === key || m.shatter?.shard === key);
    return summoner ? firstAppearance(summoner.key) : undefined;
}

function questPage(ctx: Ctx, key: string, status: Discovery): Node[] {
    const {state} = ctx;
    const quest = quests[key];
    const progress = getQuestProgress(state, key);
    const last = quest.encounters[quest.encounters.length - 1];
    const boss = last?.tier === 'R' ? last.monsters[0] : undefined;
    const rite = quest.modifiers.find(m => m.rite)?.rite;
    const pools = (['C', 'U', 'R', 'M'] as Tier[]).map(t => [t, progress.revealed[t]] as const).filter(([, l]) => l.length);
    const bosses: [string, string][] = [];
    if (boss && monsterStatus(state, boss) !== 'unknown') bosses.push([`monsters:${boss}`, monsters[boss].name]);
    if (quest.boss && monsterStatus(state, quest.boss.monster) !== 'unknown') bosses.push([`monsters:${quest.boss.monster}`, monsters[quest.boss.monster].name]);
    if (rite && monsterStatus(state, rite.boss) !== 'unknown') bosses.push([`monsters:${rite.boss}`, monsters[rite.boss].name]);
    return [
        para(quest.description),
        facts([
            ['Levels', quest.levelBand ? `${quest.levelBand[0]} to ${quest.levelBand[1]}` : null],
            ['Encounters', String(quest.encounters.length)],
            ['Entry fee', quest.entryFee ? `${quest.entryFee} gold` : 'Free'],
            ['Bosses', bosses.length ? linkList(ctx, bosses) : null],
            ['Modifiers', linkList(ctx, quest.modifiers.map(m => [`modifiers:${m.key}`, m.name]))],
            ['Record', `${progress.runs} run${progress.runs === 1 ? '' : 's'} · ${progress.fullClears} full clear${progress.fullClears === 1 ? '' : 's'}${status === 'known' ? '' : ` · best encounter ${progress.bestEncounter + 1}`}`],
        ]),
        areaRules(quest, state),
        pools.length ? h('h4', null, 'Rewards found') : null,
        ...pools.map(([t, list]) => para(h('span', {class: 'muted'}, cap(tierWord[t]) + ': '), linkList(ctx, list.filter(k => !isPremium(k)).map(k => [`materials:${k}`, materials[k].name])))),
        h('div', {class: 'row'}, goButton('Open quest', () => { ctx.ui.panel = {kind: 'quest', key}; ctx.refresh(); })),
    ].filter(Boolean) as Node[];
}

// ---------------- The panel ----------------

export function codexPanel(ctx: Ctx, shell: (title: string, subtitle: string | Node | null, ...body: (Node | null)[]) => HTMLElement): HTMLElement {
    const {state, ui} = ctx;
    const cx = ui.codex ??= {section: 'mechanics', back: [], query: ''};
    const q = cx.query.trim().toLowerCase();
    const all = SECTIONS.map(s => ({s, list: entries(ctx, s.key)}));
    // The section in view counts as seen.
    const viewed = (state.codex ??= {}).viewed ??= {};
    const current = all.find(a => a.s.key === cx.section)!;
    viewed[cx.section] = current.list.filter(discovered).length;

    const search = h('input', {class: 'codexsearch', type: 'search', placeholder: 'Search the Codex', value: cx.query,
        oninput: (e: Event) => { cx.query = (e.target as HTMLInputElement).value; ctx.refresh(); }}) as HTMLInputElement;
    const tabs = h('div', {class: 'cx-tabs'}, ...SECTIONS.map(s => h('button', {class: 'cx-tab' + (s.key === cx.section && !q ? ' on' : ''),
        onclick: () => { cx.section = s.key; cx.query = ''; cx.entry = null; cx.back = []; ctx.refresh(); }}, s.name)));

    const row = (e: Entry, section?: string) => h('button', {class: 'cx-row' + (e.id === cx.entry ? ' on' : '') + (e.status === 'unknown' ? ' unknown' : ''),
        onclick: () => { if (cx.entry && cx.entry !== e.id) cx.back.push(cx.entry); cx.entry = e.id; ctx.refresh(); }},
        h('span', {class: 'cx-ico'}, e.status === 'unknown' ? (e.id.startsWith('classes:') ? h('span', {class: 'cx-pair'}, h('span', {class: 'cx-q big'}, '?'), h('span', {class: 'cx-q big'}, '?')) : h('span', {class: 'cx-q'}, '?')) : e.icon?.() ?? null),
        h('span', {class: 'grow'}, e.status === 'unknown' ? '???' : e.name, section ? h('span', {class: 'muted small'}, ' · ' + section) : null,
            e.status === 'unknown' && e.hint ? h('div', {class: 'muted small'}, e.hint) : null),
        e.status === 'seen' && cx.section !== 'mechanics' ? h('span', {class: 'cx-seen', title: e.id.startsWith('monsters:') ? 'Seen, not yet defeated' : 'Seen, not fully known'}) : null);

    let list: HTMLElement;
    if (q) {
        const hits = all.flatMap(a => a.list.filter(e => discovered(e) && (e.name.toLowerCase().includes(q) || (e.words ?? '').toLowerCase().includes(q))).map(e => ({e, s: a.s})));
        // Name matches first.
        hits.sort((a, b) => Number(!a.e.name.toLowerCase().includes(q)) - Number(!b.e.name.toLowerCase().includes(q)));
        list = h('div', {class: 'cx-list'}, ...(hits.length ? hits.slice(0, 80).map(x => row(x.e, x.s.name)) : [h('div', {class: 'muted small', style: 'padding:8px'}, 'Nothing found.')]));
    } else {
        const found = current.list.filter(discovered).length;
        list = h('div', {class: 'cx-list'},
            cx.section !== 'mechanics' ? h('div', {class: 'muted small cx-count'}, `${found} of ${current.list.length} found`) : null,
            ...current.list.map(e => row(e)));
    }

    const entry = cx.entry ? all.flatMap(a => a.list).find(e => e.id === cx.entry) : undefined;
    const back = cx.back.length
        ? h('button', {class: 'btn small', onclick: () => { cx.entry = cx.back.pop() ?? null; ctx.refresh(); }}, '← Back')
        : h('button', {class: 'btn small cx-tolist', onclick: () => { cx.entry = null; ctx.refresh(); }}, '← List');
    const page = entry ? h('article', {class: 'cx-entry'},
        h('div', {class: 'row cx-entryhead'}, back,
            h('h3', {class: 'grow'}, entry.status === 'unknown' ? '???' : entry.name)),
        ...renderEntry(ctx, entry.id, entry.status, entry.hint)) : h('div', {class: 'cx-entry cx-empty muted'}, 'Pick an entry, or search above.');

    const returnTo = cx.returnTo && cx.returnTo.kind !== 'codex' ? cx.returnTo : null;
    const panel = shell('Codex', returnTo ? h('button', {class: 'btn small', onclick: () => { ui.panel = returnTo; ctx.refresh(); }}, '← Back to where you were') : 'Everything the guild has learned',
        search, tabs, h('div', {class: 'cx-body' + (entry ? ' has-entry' : '')}, list, page));
    panel.classList.add('wide', 'codex');
    return panel;
}

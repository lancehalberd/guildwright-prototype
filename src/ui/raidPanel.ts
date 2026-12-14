import {EROSION_CAP, EROSION_EVERY, EROSION_PER_STACK, FAME_STEP, raids, type RaidAbility} from '../data/raids';
import {uniques, type UniqueDef} from '../data/uniques';
import {monsters} from '../data/quests';
import {formatStat, formatStatValue, statDefs} from '../data/stats';
import {itemTypes} from '../data/items';
import {abandonRaid, heroRaid, heroRoster, raidBlocked, raidBoss, raidBossStats, raidGold, raidReady, raidSecondsAway, raidSecondsLeft, raidState, raidTimeLimit, uniqueFound, raidUnlocked, setRaidRoster, startRaid} from '../engine/raids';
import {isDebugMode, levelForPower} from '../engine/state';
import {ruleInfo} from '../engine/rules';
import {getCachedStats} from '../engine/stats';
import {classIcon, craftedArt} from './icons';
import {heroPortrait} from './portraits';
import {monsterArtUrl} from './monsterArt';
import {h, shortNumber} from './dom';
import type {Adventurer, GameState, StatKey} from '../engine/types';

// The raid panel: the boss and its abilities, the party and queue, Send or Retreat, the record and
// fame steps, and the drop pool. Rebuilt with the other panels, so its clock and bars stay live.
export interface RaidCtx {state: GameState, refresh: () => void, toast: (text: string) => void, selectHero: (id: string) => void, openBattle: (id: string) => void, link: (id: string, label: string) => HTMLElement}

const clock = (seconds: number) => {
    const s = Math.max(0, Math.ceil(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const pct = (v: number) => `${Math.round(v * 100)}%`;

function abilityText(a: RaidAbility): string {
    if (a.special === 'burrow') return `Every ${a.every} s it burrows, taking 90% less damage for its next 3 turns, then erupts under the front hero for ${a.then?.ability.damage ?? 0}x a normal hit.`;
    if (a.special === 'displace') return `Every ${a.every} s it swaps the front hero with the last fighting hero, so whoever was safe at the back takes the blows.`;
    const who = a.targets === 'front' ? 'the front hero' : a.targets === 'front2' ? 'the two front heroes' : 'every fighting hero';
    const hit = a.damage ? `hits ${who} for ${a.damage}x a normal hit${a.type ? ` of ${a.type} damage` : ''}` : `reaches ${who}`;
    const ail = a.applies ? `${a.damage ? ' and ' : ', '}${a.applies.ailment === 'snare' ? 'snares' : a.applies.ailment === 'chill' ? 'chills' : a.applies.ailment === 'shock' ? 'shocks' : a.applies.ailment === 'weaken' ? 'weakens' : 'afflicts'} them` : '';
    return `Every ${a.every} s it ${hit}${ail}.`;
}

export function uniqueStatsText(def: UniqueDef): string {
    const fixed = Object.entries(def.stats).map(([k, v]) => formatStat(k as StatKey, v!));
    const rolled = Object.entries(def.rolls).map(([k, [lo, hi]]) => `+${formatStatValue(k as StatKey, lo)} to ${formatStatValue(k as StatKey, hi)} ${statDefs[k as StatKey].label}`);
    return [...rolled, ...fixed].join(', ') + (def.decorations ? ` · ${def.decorations} decoration slot${def.decorations > 1 ? 's' : ''}` : '');
}

function heroChip(ctx: RaidCtx, hero: Adventurer, status: string, actions: HTMLElement[]): HTMLElement {
    const stats = getCachedStats(ctx.state, hero);
    return h('div', {class: 'raidhero row small'},
        h('button', {class: 'raidhero-face', title: `Show ${hero.name}`, onclick: () => ctx.selectHero(hero.id)}, heroPortrait(hero) ?? classIcon(hero.classKey)),
        h('div', {class: 'grow'},
            h('div', null, h('strong', null, hero.name), h('span', {class: 'muted'}, ` · L${hero.level}`)),
            h('div', {class: 'muted'}, status),
            h('div', {class: 'bar thin'}, h('span', {style: `width:${100 * Math.max(0, hero.hp) / stats.maxHealth}%`}))),
        ...actions);
}

export function raidPanel(ctx: RaidCtx, key: string, shell: (title: string, subtitle: string, ...body: (Node | null)[]) => HTMLElement): HTMLElement {
    const {state} = ctx;
    const def = raids[key];
    const rs = raidState(state, key);
    const attempt = rs.attempt;
    const unlocked = raidUnlocked(state, key);
    // Debug mode: a defeated boss can be challenged again without waiting out its cooldown.
    const ready = raidReady(state, key) || unlocked && isDebugMode();
    const boss = attempt ? raidBoss(attempt, def) : undefined;
    const bossStats = raidBossStats(def);
    const subtitle = !unlocked ? 'Not unlocked yet' : attempt ? `Under way · ${clock(raidSecondsLeft(state, key))} left` : ready && raidReady(state, key) ? `${def.title} · party of ${def.party}` : ready ? `Debug: cooldown skipped · back in ${clock(raidSecondsAway(state, key))}` : `Defeated · back in ${clock(raidSecondsAway(state, key))}`;
    const roster = [...rs.party, ...rs.queue];
    const heroOf = (id: string) => state.adventurers.find(a => a.id === id);
    const move = (id: string, dir: -1 | 1) => {
        const list = [...roster];
        const i = list.indexOf(id), j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        setRaidRoster(state, key, list);
        ctx.refresh();
    };
    const remove = (id: string) => { setRaidRoster(state, key, roster.filter(x => x !== id)); ctx.refresh(); };
    const add = (id: string) => { setRaidRoster(state, key, [...roster, id]); ctx.refresh(); };
    const status = (id: string): string => {
        if (!attempt) return roster.indexOf(id) < def.party ? `Party slot ${roster.indexOf(id) + 1}` : `Queued ${roster.indexOf(id) - def.party + 1}`;
        const i = attempt.line.indexOf(id);
        if (i === 0) return 'Fighting · at the front';
        if (i > 0) return 'Fighting';
        if (attempt.queue.includes(id)) return `Waiting · ${attempt.queue.indexOf(id) + 1} in the queue`;
        const a = heroOf(id)?.activity;
        return a?.kind === 'resting' ? `Recovering · ${Math.ceil(a.remaining)}s` : 'Recovering';
    };
    const rosterRows = roster.map((id, i) => {
        const hero = heroOf(id);
        if (!hero) return null;
        const fighting = attempt?.line.includes(id);
        return h('div', {class: 'raidslot' + (i < def.party ? ' party' : ' reserve') + (fighting ? ' fighting' : '')},
            heroChip(ctx, hero, status(id), [
                fighting ? h('button', {class: 'btn small', title: 'Watch the fight', onclick: () => ctx.openBattle(id)}, 'Watch') : null,
                // The roster is locked while the fight runs: Retreat to change it.
                attempt ? null : h('button', {class: 'btn small', title: 'Move up', disabled: i === 0, onclick: () => move(id, -1)}, '↑'),
                attempt ? null : h('button', {class: 'btn small', title: 'Move down', disabled: i === roster.length - 1, onclick: () => move(id, 1)}, '↓'),
                attempt ? null : h('button', {class: 'btn small', title: 'Take off the roster', onclick: () => remove(id)}, '×'),
            ].filter(Boolean) as HTMLElement[]));
    });
    const others = state.adventurers.filter(a => !roster.includes(a.id));
    const steps = rs.steps;
    const send = h('button', {class: 'btn primary', disabled: !!raidBlocked(state, key), title: raidBlocked(state, key) ?? `Send the party. The clock starts now: ${raidTimeLimit(state, def) / 60} minutes.`,
        onclick: () => {
            const err = startRaid(state, key);
            if (err) { ctx.toast(err); ctx.refresh(); return; }
            // The fight opens in the battle view.
            const first = raidState(state, key).attempt?.line[0] ?? raidState(state, key).party[0];
            if (first) ctx.openBattle(first); else ctx.refresh();
        }}, `Challenge ${def.name}`);
    const retreat = h('button', {class: 'btn', onclick: () => { abandonRaid(state, key); ctx.refresh(); }}, 'Retreat');
    const totalFame = Math.round(def.fame * (1 + FAME_STEP * 10));
    return shell(def.name, subtitle,
        // The boss, its life and the clock.
        h('div', {class: 'raidboss'},
            monsterArtUrl(def.boss) ? h('img', {class: 'raidboss-art', src: monsterArtUrl(def.boss)!, alt: '', draggable: 'false'}) : null,
            h('div', {class: 'grow'},
                h('div', null, h('strong', null, monsters[def.boss].name), h('span', {class: 'muted small'}, ` · ${shortNumber(bossStats.hp)} life · hits for about ${shortNumber(bossStats.damage)}`)),
                h('div', {class: 'bar raidlife'}, h('span', {style: `width:${boss ? 100 * Math.max(0, boss.hp) / boss.maxHp : 100}%`})),
                h('div', {class: 'muted small'}, attempt && boss ? `${pct(1 - Math.max(0, boss.hp) / boss.maxHp)} of its life taken · ${clock(raidSecondsLeft(state, key))} left` : `Record: ${pct(rs.best)} of its life · ${rs.kills} kill${rs.kills === 1 ? '' : 's'}`))),
        h('div', {class: 'row', style: 'gap:6px;margin:8px 0'}, attempt ? retreat : send),
        h('h3', null, `Party (${Math.min(def.party, roster.length)}/${def.party}) and queue`),
        h('p', {class: 'muted small', style: 'margin:0 0 6px'}, `The first ${def.party === 1 ? 'hero fights' : `${def.party} heroes fight`}; the rest wait in the queue and step in as heroes fall. `, ctx.link('mechanics:raids', 'Raids')),
        h('div', {class: 'list'}, ...rosterRows),
        // Heroes can only be added while the boss is here and no fight is running: the roster is locked
        // during an attempt.
        attempt ? h('div', {class: 'muted small', style: 'margin-top:8px'}, 'The party is set for this fight. Retreat to change it.')
        : !ready ? h('div', {class: 'muted small', style: 'margin-top:8px'}, raidUnlocked(state, key) ? `${def.name} is away. Heroes can join once it returns in ${clock(raidSecondsAway(state, key))}.` : `Heroes can join once ${def.name} appears.`)
        : others.length ? h('div', {class: 'raidadd'}, h('h3', null, 'Add heroes'),
            h('div', {class: 'list'}, ...others.map(hero => {
                const elsewhere = heroRoster(state, hero.id);
                const busy = heroRaid(state, hero.id);
                return heroChip(ctx, hero, busy ? `Fighting ${busy.def.name}` : elsewhere ? `On the ${raids[elsewhere].name} roster` : hero.assignment ? 'On a quest' : 'At the guild',
                    busy ? [] : [h('button', {class: 'btn small', onclick: () => add(hero.id)}, elsewhere ? 'Move here' : 'Add')]);
            }))) : null,
        h('h3', null, 'Abilities'),
        h('div', {class: 'arearules'},
            h('div', null, h('strong', null, 'Erosion. '), `Every ${EROSION_EVERY} s a hero spends fighting it lowers their armor, evasion, block, dodge, resistances, max life, max ward, life regen, leech, life on hit and ward gains by ${pct(EROSION_PER_STACK)}, down to ${pct(1 - EROSION_CAP)}. It clears when they leave the fight.`),
            ...def.abilities.map(a => h('div', null, h('strong', null, a.name + '. '), abilityText(a))),
            def.frenzy ? h('div', null, h('strong', null, 'Deep Frenzy. '), `At ${def.frenzy.at.map(pct).join(' and ')} life it attacks ${pct(def.frenzy.speed)} faster each time.`) : null,
            def.storm ? h('div', null, h('strong', null, 'Shifting Storm. '), `Every ${def.storm.every} s all its damage turns into the next element: ${def.storm.cycle.join(', then ')}.`) : null,
            monsters[def.boss].summon ? h('div', null, h('strong', null, monsters[def.boss].summon!.name + '. '), `At ${monsters[def.boss].summon!.at.map(pct).join(', ')} life, ${monsters[def.boss].summon!.count} ${monsters[monsters[def.boss].summon!.monster].name}s join the fight. Each attacks a hero of its own, and the heroes must cut through them to reach the boss.`) : null,
            def.locks ? h('div', null, h('strong', null, 'Four Locks. '), `Each quarter of its life brings an area rule: ${def.locks.map(r => ruleInfo[r[0]].name).join(', then ')}.`) : null),
        h('h3', null, 'Rewards'),
        h('div', {class: 'muted small'}, def.pool.length ? `Each kill: ${shortNumber(raidGold(state, def))} gold and one of its ${def.pool.length} uniques, revealed below once found. It then leaves for ${def.cooldown / 60} minutes. No XP.` : `Each kill: ${shortNumber(raidGold(state, def))} gold. It then leaves for ${def.cooldown / 60} minutes. No XP.`),
        h('div', {class: 'muted small'}, `Fame, once only: ${Math.round(def.fame * FAME_STEP)} per new 10% record (${steps}/10 reached), ${totalFame} in all. `, ctx.link('mechanics:raids', 'Raid fame')),
        h('div', {class: 'list', style: 'margin-top:6px'}, ...def.pool.map(k => {
            const u = uniques[k];
            if (!uniqueFound(state, k)) return h('div', {class: 'craftedrow uniquerow'}, h('div', {class: 'small craftedbody'},
                h('span', {class: 'rowart listart unknownart'}, '?'),
                h('div', {class: 'grow'},
                    h('div', null, h('span', {class: 'muted'}, '? ? ?')),
                    h('div', {class: 'muted small'}, 'Not found yet. Defeat the boss to discover it.'))));
            return h('div', {class: 'craftedrow uniquerow'}, h('div', {class: 'small craftedbody'},
                h('span', {class: 'rowart listart'}, craftedArt({itemType: u.itemType, base: [], unique: u.key})),
                h('div', {class: 'grow'},
                    h('div', null, h('span', {class: 'uniquename'}, u.name), h('span', {class: 'muted small'}, ` · ${itemTypes[u.itemType].name} · power ${u.power} · level ${levelForPower(u.power)}`)),
                    h('div', {class: 'mods'}, uniqueStatsText(u)),
                    h('div', {class: 'muted small lore'}, u.lore))));
        })),
    );
}

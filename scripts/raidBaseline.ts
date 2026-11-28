// Prints each candidate baseline boss's life and damage per second at its quest's final encounter.
import {quests} from '../src/data/quests';
import {getMonsterStats} from '../src/engine/runner';
const pairs: [string, string][] = [['hollowMines', 'broodmother'], ['ashenPeaks', 'ashenWyrm'], ['sunkenMarsh', 'bogHag'], ['thunderheadCrags', 'thunderbird'], ['sunderedRift', 'riftWarden'], ['amberHive', 'hiveQueen'], ['duskgraveNecropolis', 'paleLich'], ['ironboundFoundry', 'forgeTitan'], ['skyspireAerie', 'skySovereign'], ['shatteredThrone', 'shatteredKing']];
for (const [q, m] of pairs) {
    const quest = quests[q];
    const s = getMonsterStats(quest, quest.encounters.length - 1, m);
    console.log(q.padEnd(22), m.padEnd(14), 'hp', Math.round(s.hp), 'hit', s.damage.toFixed(1), 'aps', s.attacksPerSecond.toFixed(2), 'dps', (s.damage * s.attacksPerSecond).toFixed(1), 'armor', Math.round(s.armor), 'acc', Math.round(s.accuracy), 'eva', Math.round(s.evasion));
}

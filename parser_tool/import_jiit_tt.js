// parser_tool/import_jiit_tt.js
// Loads fallback Even 2027 timetable grids from the MIT-licensed jiit-tt snapshot
// ONLY for (semester, series) pairs that do NOT already exist in raw_data/.
// When an official {sem}-{series}.xlsx is added to raw_data/, it automatically overrides this.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dictionaries = require('./dictionaries');

const LAB_PERIODS = { GE111: 3, GE112: 3, CS245: 1, BT212: 1 };

const ELECTIVE_CAT_MAP = {
    'DE-1': { id: 'de1', label: 'DE-1 (Dept. Elective)', optional: false },
    'HSS-1': { id: 'hss1', label: 'HSS-1 (HSS Elective)', optional: false },
    'Minor': { id: 'minor', label: 'Minor Degree (Optional)', optional: true },
    'Backlog': { id: 'backlog', label: 'Backlog (Optional)', optional: true }
};

function computeDuration(entry) {
    if (entry.p && entry.p > 0) return entry.p;
    if (entry.t === 'P') {
        const m = (entry.c || '').match(/([A-Z]{2}\d{3})$/);
        if (m && LAB_PERIODS[m[1]]) return LAB_PERIODS[m[1]];
        return 2;
    }
    return 1;
}

function mapType(t) {
    if (t === 'P') return 'lab';
    if (t === 'T') return 'tut';
    return 'lec';
}

function loadFallbackFromJiitTT(existingPairs, targetSemesters = ['2', '4']) {
    const srcPath = path.join(__dirname, 'jiit_tt_source.js');
    if (!fs.existsSync(srcPath)) return null;

    const code = fs.readFileSync(srcPath, 'utf8');
    const ctx = vm.createContext({});
    vm.runInContext(
        code.replace(/^export\s+/gm, '') + '\n;this._exp = { CODES, COURSES, FACULTY_128, FACULTY_62, CAMPUSES };',
        ctx
    );
    const { COURSES, FACULTY_128, FACULTY_62, CAMPUSES } = ctx._exp;

    const addedSchedules = {};   // { sem: { batch: [cls, ...] } }
    const addedSeries = {};      // { sem: { batch: series } }
    const addedElectives = {};   // { sem: { version, categories, options } }
    const facultyBySem = {};     // { sem: { series: { code: fullName } } }
    const lunchHours = {};       // { sem: { series: hour } }
    const summary = [];

    Object.entries(CAMPUSES).forEach(([series, campusObj]) => {
        const campusFac = series === '128' ? (FACULTY_128 || {}) : (FACULTY_62 || {});
        Object.entries(campusObj.sems || {}).forEach(([sem, semObj]) => {
            if (semObj.past) return;
            if (!targetSemesters.includes(String(sem))) return;

            if (!lunchHours[sem]) lunchHours[sem] = {};
            lunchHours[sem][series] = 8 + (typeof semObj.lunch === 'number' ? semObj.lunch : 5);

            // Always capture accurate per-(sem, series) faculty table (prevents cross-sem/campus collisions like ANK, SAK, AKB, AKM, HMA, HMB)
            if (!facultyBySem[sem]) facultyBySem[sem] = {};
            facultyBySem[sem][series] = { ...campusFac, ...(semObj.faculty || {}) };

            // Skip grids that already have an official Excel parsed from raw_data/
            const pairKey = `${sem}-${series}`;
            if (existingPairs.has(pairKey)) return;

            if (!addedSchedules[sem]) addedSchedules[sem] = {};
            if (!addedSeries[sem]) addedSeries[sem] = {};

            // Map every course code that belongs to an elective group -> { catMeta, canonicalCode }
            const electiveCodeMap = {};
            const electiveGroups = Array.isArray(semObj.electives) ? semObj.electives : [];
            electiveGroups.forEach(group => {
                const baseMeta = ELECTIVE_CAT_MAP[group.id] || {
                    id: group.id.toLowerCase().replace(/[^a-z0-9]+/g, ''),
                    label: group.title || group.id,
                    optional: !!group.optional
                };
                const catMeta = { ...baseMeta };
                if (group.optional) catMeta.optional = true;

                (group.options || []).forEach(optCodes => {
                    if (!Array.isArray(optCodes) || optCodes.length === 0) return;
                    const canonicalCode = optCodes[0];
                    optCodes.forEach(codeStr => {
                        electiveCodeMap[codeStr] = { catMeta, canonicalCode };
                    });
                });
            });

            const elecOptMaps = {}; // { catId: Map(code -> { code, title, batches:Set, slots:[] }) }
            const elecCatMetaById = {};
            let coreCount = 0;
            let elecSlotCount = 0;

            (semObj.batches || []).forEach(bName => {
                addedSchedules[sem][bName] = [];
                addedSeries[sem][bName] = String(series);
            });

            (semObj.week || []).forEach((dayEntries, dayIdx) => {
                const day = dayIdx + 1;
                (dayEntries || []).forEach(entry => {
                    const start = 8 + entry.s;
                    const duration = computeDuration(entry);
                    const type = mapType(entry.t);
                    const semDict = dictionaries[`subjectsSem${sem}`] || {};
                    const rawTitle = semDict[entry.c] || ((COURSES[entry.c] && (COURSES[entry.c].full || COURSES[entry.c].short)) ? (COURSES[entry.c].full || COURSES[entry.c].short) : entry.c);
                    const cleanTitle = String(rawTitle).replace(/\s*\(?Lab\)?$/ig, '').trim();
                    const room = (entry.r || '').trim() || 'TBA';
                    const teacher = Array.isArray(entry.f) && entry.f.length > 0
                        ? entry.f.map(f => String(f).trim()).filter(Boolean).join(',') || 'TBA'
                        : 'TBA';
                    const batches = Array.isArray(entry.b) ? entry.b.filter(Boolean) : [];
                    if (batches.length === 0) return;

                    const elecInfo = electiveCodeMap[entry.c];
                    if (elecInfo) {
                        const { catMeta, canonicalCode } = elecInfo;
                        elecCatMetaById[catMeta.id] = catMeta;
                        if (!elecOptMaps[catMeta.id]) elecOptMaps[catMeta.id] = new Map();
                        const optMap = elecOptMaps[catMeta.id];

                        if (!optMap.has(canonicalCode)) {
                            const semDictOpt = dictionaries[`subjectsSem${sem}`] || {};
                            const optTitle = semDictOpt[canonicalCode] || ((COURSES[canonicalCode] && (COURSES[canonicalCode].full || COURSES[canonicalCode].short))
                                ? String(COURSES[canonicalCode].full || COURSES[canonicalCode].short).trim()
                                : canonicalCode);
                            optMap.set(canonicalCode, {
                                code: canonicalCode,
                                title: optTitle,
                                batches: new Set(),
                                slots: []
                            });
                        }

                        const opt = optMap.get(canonicalCode);
                        batches.forEach(b => opt.batches.add(b));
                        opt.slots.push({
                            day,
                            start,
                            duration,
                            title: cleanTitle,
                            code: room,
                            teacher,
                            type,
                            batches: [...batches]
                        });
                        elecSlotCount++;
                        return;
                    }

                    // Core class
                    batches.forEach(bName => {
                        if (!addedSchedules[sem][bName]) {
                            addedSchedules[sem][bName] = [];
                            addedSeries[sem][bName] = String(series);
                        }
                        addedSchedules[sem][bName].push({
                            day,
                            start,
                            duration,
                            title: cleanTitle,
                            code: room,
                            teacher,
                            type
                        });
                        coreCount++;
                    });
                });
            });

            // Build electivesConfig fragment for this (sem, series)
            const catOrder = ['de1', 'hss1', 'minor', 'backlog'];
            const allCatIds = [
                ...catOrder.filter(id => elecOptMaps[id] && elecOptMaps[id].size > 0),
                ...Object.keys(elecOptMaps).filter(id => !catOrder.includes(id) && elecOptMaps[id].size > 0)
            ];
            if (allCatIds.length > 0) {
                if (!addedElectives[sem]) addedElectives[sem] = { categories: [], options: {} };
                allCatIds.forEach(catId => {
                    if (!addedElectives[sem].categories.some(c => c.id === catId)) {
                        addedElectives[sem].categories.push(elecCatMetaById[catId]);
                    }
                    if (!addedElectives[sem].options[catId]) addedElectives[sem].options[catId] = [];
                    const opts = Array.from(elecOptMaps[catId].values()).map(opt => {
                        opt.slots.sort((a, b) => a.day !== b.day ? a.day - b.day : (a.start !== b.start ? a.start - b.start : a.code.localeCompare(b.code)));
                        return {
                            code: opt.code,
                            title: opt.title,
                            batches: Array.from(opt.batches).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
                            slots: opt.slots
                        };
                    });
                    addedElectives[sem].options[catId].push(...opts);
                });
            }

            summary.push({
                sem,
                series,
                batches: Object.keys(addedSchedules[sem]).filter(b => addedSeries[sem][b] === String(series)).length,
                coreCount,
                elecSlotCount
            });
        });
    });

    return {
        addedSchedules,
        addedSeries,
        addedElectives,
        facultyBySem,
        lunchHours,
        faculty62: FACULTY_62 || {},
        faculty128: FACULTY_128 || {},
        summary
    };
}

module.exports = { loadFallbackFromJiitTT };

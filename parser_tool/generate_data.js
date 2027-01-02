const fs = require('fs');
const dictionaries = require('./dictionaries'); 
const staticData = require('./static_data');    

let overrides = { deletions: [], additions: [] };
try { overrides = require('./manual_overrides'); } catch (err) {}
let loadFallbackFromJiitTT = null;
try { ({ loadFallbackFromJiitTT } = require('./import_jiit_tt')); } catch (err) {}

if (!fs.existsSync('parsed_output.json')) {
    console.warn('🚨 parsed_output.json not found. Outputting empty data.js');
    fs.writeFileSync('../js/data.js', 'const scheduleMap = {}; const facultyNames = {}; const ROOM_LOCATIONS = {};');
    process.exit(0);
}
const rawData = JSON.parse(fs.readFileSync('parsed_output.json', 'utf8'));

// Smart Subject Lookup: Handles both "24B11CS312" and "CS312" automatically!
function getSubjectName(code, semester) {
    let cleanCode = code.replace(/\(.*\)/, '').trim();
    let subjDict = dictionaries[`subjectsSem${semester}`] || {};

    // Try exact match first (e.g., 24B11CS312)
    if (subjDict[cleanCode]) return subjDict[cleanCode];
    
    // Try short-code match (e.g., extracts CS312 from 24B11CS312)
    let shortCodeMatch = cleanCode.match(/[A-Z]{2}\d{3,4}/);
    if (shortCodeMatch && subjDict[shortCodeMatch[0]]) {
        return subjDict[shortCodeMatch[0]];
    }
    return subjDict[code] || code;
}

// Master object: { "2": { "A1": [...] }, "4": { "A1": [...] } }
const finalBatches = {};
const batchSeriesMap = {};

rawData.forEach(entry => {
    const dayIndex = entry.day;
    const batchName = entry.batch;
    const actualHour = entry.start;
    const semester = entry.semester || "3"; // Default to 3

    if (!finalBatches[semester]) finalBatches[semester] = {};
    if (!batchSeriesMap[semester]) batchSeriesMap[semester] = {};

    // Overrides: Deletions
    if (overrides.deletions.some(del => del.batch === batchName && del.day === dayIndex && del.start === actualHour && (!del.semester || del.semester == semester))) return;

    if (entry.subject === 'UNKNOWN') return; // Skip unstructured notes

    // Create batch object if it doesn't exist
    if (!finalBatches[semester][batchName]) finalBatches[semester][batchName] = [];
    if (!batchSeriesMap[semester][batchName]) batchSeriesMap[semester][batchName] = entry.series || "62";

    let finalSubject = getSubjectName(entry.subject, semester);
    
    if (entry.subject === 'HS111' || finalSubject.includes('UHV')) {
        finalSubject = (entry.type === 'LAB' || entry.duration > 1) ? "Life Skills" : "UHV";
    } else if (entry.subject === 'GE112' || finalSubject.toLowerCase().includes('workshop')) {
        finalSubject = "Workshop";
    }
    
    // Strip "Lab" or "(Lab)" from the title (case insensitive) at the end of the string
    finalSubject = finalSubject.replace(/\s*\(?Lab\)?$/ig, '').trim();
    if (entry.subBatch) {
        finalSubject = `${finalSubject} (G${entry.subBatch})`;
    }

    let finalDuration = entry.duration;
    const is128Batch = entry.series === "128";
    if (entry.type === 'LAB' || entry.duration > 1) {
        finalDuration = 2;
        if (is128Batch && finalSubject.includes('Workshop')) finalDuration = 3;
    }
    // Strict fix for GE111 3hr duration
    if (entry.subject && entry.subject.toUpperCase().includes('GE111')) {
        finalDuration = 3;
    }

    // Smart 128 Teacher Codes
    let finalTeacher = entry.teacher;
    if (is128Batch) {
        let teacherArray = finalTeacher.split(/[\/,]+/);
        finalTeacher = teacherArray.map(t => {
            let tClean = t.trim();
            if (dictionaries.teachers128[tClean + '1']) return tClean + '1';
            return tClean;
        }).join(',');
    }

    finalBatches[semester][batchName].push({
        day: dayIndex, start: actualHour, duration: finalDuration,
        title: finalSubject, code: entry.room, teacher: finalTeacher, type: entry.type.toLowerCase() 
    });
});

// Overrides: Additions
if (overrides.additions && overrides.additions.length > 0) {
    overrides.additions.forEach(newClass => {
        const bName = newClass.batch;
        const sem = newClass.semester || "3";
        
        if (!finalBatches[sem]) finalBatches[sem] = {};
        if (!finalBatches[sem][bName]) finalBatches[sem][bName] = [];
        
        // Priority Overwrite: Remove any existing class at this day and start time
        finalBatches[sem][bName] = finalBatches[sem][bName].filter(c => !(c.day === newClass.day && c.start === newClass.start));
        
        finalBatches[sem][bName].push({
            day: newClass.day, start: newClass.start, duration: newClass.duration,
            title: newClass.title, code: newClass.code, teacher: newClass.teacher, type: newClass.type
        });
    });
}

// Overrides: Edits
if (overrides.edits && overrides.edits.length > 0) {
    overrides.edits.forEach(edit => {
        const bName = edit.batch;
        const sem = edit.semester || "3";
        
        if (finalBatches[sem] && finalBatches[sem][bName]) {
            let classToEdit = finalBatches[sem][bName].find(c => c.day === edit.day && c.start === edit.start);
            if (classToEdit && edit.changes) {
                Object.assign(classToEdit, edit.changes);
            }
        }
    });
}

// Kill Switch
let totalParsedBatches = 0;
Object.values(finalBatches).forEach(semObj => totalParsedBatches += Object.keys(semObj).length);

if (totalParsedBatches < 5) {
    console.error(`🚨 FATAL ERROR: Only ${totalParsedBatches} total batches parsed!`);
    process.exit(1);
}

// === BUILD ELECTIVES CONFIG (per semester) ===
const electivesConfigObj = {};
if (fs.existsSync('parsed_electives.json')) {
    const rawElectives = JSON.parse(fs.readFileSync('parsed_electives.json', 'utf8'));
    const bySem = {};
    rawElectives.forEach(e => {
        const semKey = String(e.semester || '4');
        if (!bySem[semKey]) bySem[semKey] = [];
        bySem[semKey].push(e);
    });

    Object.keys(bySem).sort().forEach(semKey => {
        const realBatches = Object.keys(finalBatches[semKey] || {})
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

        const categoryMeta = {
            de1: { id: 'de1', label: 'DE-1 (Dept. Elective)' },
            hss1: { id: 'hss1', label: 'HSS-1 (HSS Elective)' },
            minor: { id: 'minor', label: 'Minor Degree (Optional)', optional: true }
        };
        const catOptions = {};

        bySem[semKey].forEach(entry => {
            const cat = entry.category;
            if (!catOptions[cat]) catOptions[cat] = new Map();
            const optMap = catOptions[cat];

            if (!optMap.has(entry.code)) {
                const fullTitle = getSubjectName(entry.code, semKey);
                optMap.set(entry.code, {
                    code: entry.code,
                    title: fullTitle,
                    batches: new Set(),
                    slots: []
                });
            }

            // Resolve applicable real batches (skips phantom ranges like B13 & keeps 62/128 isolated!)
            const seriesRealBatches = entry.series
                ? realBatches.filter(b => (batchSeriesMap[semKey] && batchSeriesMap[semKey][b]) === String(entry.series))
                : realBatches;
            let applicableBatches = [];
            if (entry.batchLetters && entry.batchLetters.length > 0) {
                applicableBatches = seriesRealBatches.filter(b => entry.batchLetters.includes(b.charAt(0).toUpperCase()));
            } else if (entry.explicitBatches && entry.explicitBatches.length > 0) {
                applicableBatches = seriesRealBatches.filter(b => entry.explicitBatches.includes(b));
            }
            if (applicableBatches.length === 0) return;

            const opt = optMap.get(entry.code);
            applicableBatches.forEach(b => opt.batches.add(b));

            const slotTitle = getSubjectName(entry.rawSubject || entry.code, semKey)
                .replace(/\s*\(?Lab\)?$/ig, '').trim();

            opt.slots.push({
                day: entry.day,
                start: entry.start,
                duration: entry.duration,
                title: slotTitle,
                code: entry.room,
                teacher: entry.teacher,
                type: entry.type.toLowerCase(),
                batches: applicableBatches
            });
        });

        const categories = [];
        const options = {};
        ['de1', 'hss1', 'minor'].forEach(catId => {
            if (catOptions[catId] && catOptions[catId].size > 0) {
                const builtOptions = Array.from(catOptions[catId].values())
                    .filter(opt => opt.slots.length > 0)
                    .map(opt => {
                        opt.slots.sort((a, b) => a.day !== b.day ? a.day - b.day : (a.start !== b.start ? a.start - b.start : a.code.localeCompare(b.code)));
                        return {
                            code: opt.code,
                            title: opt.title,
                            batches: Array.from(opt.batches).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })),
                            slots: opt.slots
                        };
                    })
                    .sort((a, b) => a.title.localeCompare(b.title));
                if (builtOptions.length > 0) {
                    categories.push(categoryMeta[catId]);
                    options[catId] = builtOptions;
                }
            }
        });

        if (categories.length > 0) {
            electivesConfigObj[semKey] = {
                version: `sem${semKey}-v1`,
                categories,
                options
            };
        }
    });
}

// === MERGE FALLBACK GRIDS (ONLY FOR (sem, series) MISSING FROM raw_data/) ===
const existingPairs = new Set();
Object.keys(finalBatches).forEach(sem => {
    Object.keys(finalBatches[sem]).forEach(bName => {
        const s = (batchSeriesMap[sem] && batchSeriesMap[sem][bName]) || '62';
        existingPairs.add(`${sem}-${s}`);
    });
});

let lunchHoursObj = {
    '1': { '62': 12, '128': 13 },
    '2': { '62': 12, '128': 13 },
    '3': { '62': 13, '128': 13 },
    '4': { '62': 13, '128': 12 }
};

const mergedTeachers62 = { ...(dictionaries.teachers62 || {}) };
const mergedTeachers128 = { ...(dictionaries.teachers128 || {}) };
let facultyBySemObj = {};

if (loadFallbackFromJiitTT) {
    const fb = loadFallbackFromJiitTT(existingPairs, ['2', '4']);
    if (fb) {
        lunchHoursObj = { ...lunchHoursObj, ...fb.lunchHours };

        // Per-(sem, series) faculty table: for fallback 128 grids (2-128, 4-128) and 62 Sem 2,
        // use the exact verified semester table so collisions (ANK, SAK, AKB, AKM, HMA, HMB, PRV, SHA, etc.)
        // never resolve to the wrong person! Keep 62 Sem 4's authoritative dictionaries.teachers62 untouched.
        Object.entries(fb.facultyBySem || {}).forEach(([sem, seriesMap]) => {
            if (!facultyBySemObj[sem]) facultyBySemObj[sem] = {};
            Object.entries(seriesMap).forEach(([ser, map]) => {
                if (existingPairs.has(`${sem}-${ser}`)) {
                    // Authoritative raw_data Excel (e.g. 4-62): keep dictionaries.teachers62/128 winning
                    const base = ser === '128' ? (dictionaries.teachers128 || {}) : (dictionaries.teachers62 || {});
                    facultyBySemObj[sem][ser] = { ...map, ...base };
                } else {
                    // Fallback grid (2-62, 2-128, 4-128): semester-specific table wins
                    const base = ser === '128' ? (dictionaries.teachers128 || {}) : (dictionaries.teachers62 || {});
                    facultyBySemObj[sem][ser] = { ...base, ...map };
                }
            });
        });

        // Fill ONLY missing teacher abbreviations in top-level maps (never overwrite existing dictionary entries)
        Object.entries(fb.faculty62 || {}).forEach(([k, v]) => {
            if (!mergedTeachers62[k] && v) mergedTeachers62[k] = v;
        });
        Object.entries(fb.faculty128 || {}).forEach(([k, v]) => {
            if (!mergedTeachers128[k] && v) mergedTeachers128[k] = v;
        });

        // Merge schedules & batchSeries for missing (sem, series) pairs
        Object.entries(fb.addedSchedules || {}).forEach(([sem, batchesObj]) => {
            if (!finalBatches[sem]) finalBatches[sem] = {};
            if (!batchSeriesMap[sem]) batchSeriesMap[sem] = {};
            Object.entries(batchesObj).forEach(([bName, classes]) => {
                if (!finalBatches[sem][bName]) {
                    finalBatches[sem][bName] = classes;
                    batchSeriesMap[sem][bName] = fb.addedSeries[sem][bName];
                }
            });
        });

        // Merge electives cleanly (same code merges batches + slots so no duplicate cards)
        Object.entries(fb.addedElectives || {}).forEach(([sem, cfg]) => {
            if (!electivesConfigObj[sem]) {
                electivesConfigObj[sem] = {
                    version: `sem${sem}-v1`,
                    categories: [],
                    options: {}
                };
            }
            const target = electivesConfigObj[sem];
            (cfg.categories || []).forEach(cat => {
                if (!target.categories.some(c => c.id === cat.id)) {
                    target.categories.push(cat);
                }
                if (!target.options[cat.id]) target.options[cat.id] = [];
                (cfg.options[cat.id] || []).forEach(opt => {
                    const existingOpt = target.options[cat.id].find(o => o.code === opt.code);
                    if (existingOpt) {
                        const batchSet = new Set([...(existingOpt.batches || []), ...(opt.batches || [])]);
                        existingOpt.batches = Array.from(batchSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
                        existingOpt.slots.push(...(opt.slots || []));
                        existingOpt.slots.sort((a, b) => a.day !== b.day ? a.day - b.day : (a.start !== b.start ? a.start - b.start : a.code.localeCompare(b.code)));
                    } else {
                        target.options[cat.id].push(opt);
                    }
                });
                target.options[cat.id].sort((a, b) => a.title.localeCompare(b.title));
            });
        });

        if (fb.summary.length > 0) {
            console.log('\n🌐 Fallback grids loaded from jiit-tt (MIT License):');
            fb.summary.forEach(s => {
                console.log(`   Sem ${s.sem} (${s.series}): ${s.batches} batches, ${s.coreCount} core entries, ${s.elecSlotCount} elective slots`);
            });
        }
    }
}

let scheduleMapString = "{\n";
const semesters = Object.keys(finalBatches).sort((a, b) => Number(a) - Number(b));
semesters.forEach((sem, k) => {
    scheduleMapString += `  "${sem}": {\n`;
    const sortedBatches = Object.keys(finalBatches[sem]).sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: 'base'}));
    sortedBatches.forEach((bName, i) => {
        scheduleMapString += `    "${bName}": [\n`;
        
        // Sort classes within the batch by day and then by start time to guarantee 100% deterministic order
        finalBatches[sem][bName].sort((a, b) => {
            if (a.day !== b.day) return a.day - b.day;
            return a.start - b.start;
        });

        finalBatches[sem][bName].forEach((cls, j) => {
            scheduleMapString += `      { "day": ${cls.day}, "start": ${cls.start}, "duration": ${cls.duration}, "title": ${JSON.stringify(cls.title)}, "code": ${JSON.stringify(cls.code)}, "teacher": ${JSON.stringify(cls.teacher)}, "type": ${JSON.stringify(cls.type)} }${j < finalBatches[sem][bName].length - 1 ? ',' : ''}\n`;
        });
        scheduleMapString += `    ]${i < sortedBatches.length - 1 ? ',' : ''}\n`;
    });
    scheduleMapString += `  }${k < semesters.length - 1 ? ',' : ''}\n`;
});
scheduleMapString += "}";

let fileContent = `// AUTOMATICALLY GENERATED\n// Fallback grids for 62 Sem 2, 128 Sem 2, 128 Sem 4 sourced from https://github.com/8BitsLife/jiit-tt (MIT License, Copyright (c) 2026 Gajanan Ji Sarvesh).\nconst scheduleMap = ${scheduleMapString};\nconst batchSeries = ${JSON.stringify(batchSeriesMap, null, 2)};\nconst lunchHours = ${JSON.stringify(lunchHoursObj, null, 2)};\nconst electivesConfig = ${JSON.stringify(electivesConfigObj, null, 2)};\nconst facultyBySem = ${JSON.stringify(facultyBySemObj, null, 2)};\nconst facultyNames = ${JSON.stringify(mergedTeachers62, null, 2)};\nconst facultyNames128 = ${JSON.stringify(mergedTeachers128, null, 2)};\nconst ROOM_LOCATIONS = ${JSON.stringify(staticData.classroomLocations, null, 2)};\n`;
fs.writeFileSync('../js/data.js', fileContent);

// === ACCURACY AUDIT REPORT ===
const allTeacherDict62 = mergedTeachers62;
const allTeacherDict128 = mergedTeachers128;
const unmappedSubjects = new Set();
const unmappedTeachers = new Set();
const missingRooms = new Set();
let tbaRooms = 0;
let tbaTeachers = 0;
let oobSlots = 0;

console.log('\n📋 === ACCURACY AUDIT REPORT ===');
semesters.forEach(sem => {
    const batches = Object.keys(finalBatches[sem]);
    const seriesCount = {};
    let coreTotal = 0;
    batches.forEach(b => {
        const s = (batchSeriesMap[sem] && batchSeriesMap[sem][b]) || '62';
        const tDict = (facultyBySemObj[sem] && facultyBySemObj[sem][s]) || (s === '128' ? allTeacherDict128 : allTeacherDict62);
        seriesCount[s] = (seriesCount[s] || 0) + 1;
        coreTotal += finalBatches[sem][b].length;
        finalBatches[sem][b].forEach(c => {
            if (c.day < 1 || c.day > 6 || c.start < 8 || c.start + c.duration > 17 || (c.day === 6 && c.start + c.duration > 13)) oobSlots++;
            if (!c.code || c.code === 'TBA') tbaRooms++;
            else c.code.split(',').map(r => r.trim()).filter(Boolean).forEach(r => { if (!staticData.classroomLocations[r]) missingRooms.add(r); });
            if (!c.teacher || c.teacher === 'TBA') tbaTeachers++;
            else c.teacher.split(/[,/]+/).map(t => t.trim()).filter(Boolean).forEach(t => { if (t.toUpperCase() !== 'TBA' && !tDict[t] && !tDict[t.toUpperCase()] && !allTeacherDict62[t] && !allTeacherDict128[t]) unmappedTeachers.add(`${s}:${t}`); });
            if (/^\d{2}[A-Z]\d+[A-Z]{2}\d+$/.test(c.title.replace(/\s*\(G\d+\)$/, ''))) unmappedSubjects.add(c.title);
        });
    });
    const seriesSummary = Object.entries(seriesCount).map(([k, v]) => `${k}: ${v} batches`).join(', ');
    console.log(`   Sem ${sem}: ${coreTotal} core entries (${seriesSummary})`);
});
Object.entries(electivesConfigObj).forEach(([sem, cfg]) => {
    let slotCount = 0;
    Object.values(cfg.options || {}).forEach(opts => opts.forEach(o => o.slots.forEach(s => {
        slotCount++;
        const firstB = (s.batches && s.batches[0]) || '';
        const ser = (batchSeriesMap[sem] && batchSeriesMap[sem][firstB]) || '62';
        const tDict = ser === '128' ? allTeacherDict128 : allTeacherDict62;
        if (s.day < 1 || s.day > 6 || s.start < 8 || s.start + s.duration > 17 || (s.day === 6 && s.start + s.duration > 13)) oobSlots++;
        if (!s.code || s.code === 'TBA') tbaRooms++;
        else s.code.split(',').map(r => r.trim()).filter(Boolean).forEach(r => { if (!staticData.classroomLocations[r]) missingRooms.add(r); });
        if (!s.teacher || s.teacher === 'TBA') tbaTeachers++;
        else s.teacher.split(/[,/\s]+/).map(t => t.trim().toUpperCase()).filter(Boolean).forEach(t => { if (t !== 'TBA' && !tDict[t] && !allTeacherDict62[t] && !allTeacherDict128[t]) unmappedTeachers.add(`${ser}:${t}`); });
    })));
    console.log(`   Sem ${sem} electives/minors: ${slotCount} slots`);
});
console.log(`   TBA rooms: ${tbaRooms} | TBA teachers: ${tbaTeachers} | Out-of-bounds: ${oobSlots}`);
console.log(`   Unmapped subjects (${unmappedSubjects.size}): ${[...unmappedSubjects].sort().join(', ') || 'none'}`);
console.log(`   Unmapped teachers (${unmappedTeachers.size}): ${[...unmappedTeachers].sort().join(', ') || 'none'}`);
console.log(`   Missing room popups (${missingRooms.size}): ${[...missingRooms].sort().join(', ') || 'none'}`);

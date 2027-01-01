const fs = require('fs');
const dictionaries = require('./dictionaries'); 
const staticData = require('./static_data');    

let overrides = { deletions: [], additions: [] };
try { overrides = require('./manual_overrides'); } catch (err) {}

if (!fs.existsSync('parsed_output.json')) {
    console.warn('🚨 parsed_output.json not found. Outputting empty data.js');
    fs.writeFileSync('../js/data.js', 'const scheduleMap = {}; const facultyNames = {}; const ROOM_LOCATIONS = {};');
    process.exit(0);
}
const rawData = JSON.parse(fs.readFileSync('parsed_output.json', 'utf8'));

// Smart Subject Lookup: Handles both "24B11CS312" and "CS312" automatically!
function getSubjectName(code, semester) {
    let cleanCode = code.replace(/\(.*\)/, '').trim();
    let subjDict = (semester == 1 || semester == '1')
        ? dictionaries.subjectsSem1
        : (semester == 4 || semester == '4')
            ? dictionaries.subjectsSem4
            : dictionaries.subjectsSem3;
    if (!subjDict) subjDict = {};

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

            // Resolve applicable real batches (skips phantom ranges like B13!)
            let applicableBatches = [];
            if (entry.batchLetters && entry.batchLetters.length > 0) {
                applicableBatches = realBatches.filter(b => entry.batchLetters.includes(b.charAt(0).toUpperCase()));
            } else if (entry.explicitBatches && entry.explicitBatches.length > 0) {
                applicableBatches = realBatches.filter(b => entry.explicitBatches.includes(b));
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
                categories.push(categoryMeta[catId]);
                options[catId] = Array.from(catOptions[catId].values())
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
            scheduleMapString += `      { "day": ${cls.day}, "start": ${cls.start}, "duration": ${cls.duration}, "title": "${cls.title}", "code": "${cls.code}", "teacher": "${cls.teacher}", "type": "${cls.type}" }${j < finalBatches[sem][bName].length - 1 ? ',' : ''}\n`;
        });
        scheduleMapString += `    ]${i < sortedBatches.length - 1 ? ',' : ''}\n`;
    });
    scheduleMapString += `  }${k < semesters.length - 1 ? ',' : ''}\n`;
});
scheduleMapString += "}";

let fileContent = `// AUTOMATICALLY GENERATED\nconst scheduleMap = ${scheduleMapString};\nconst batchSeries = ${JSON.stringify(batchSeriesMap, null, 2)};\nconst electivesConfig = ${JSON.stringify(electivesConfigObj, null, 2)};\nconst facultyNames = ${JSON.stringify(dictionaries.teachers62, null, 2)};\nconst facultyNames128 = ${JSON.stringify(dictionaries.teachers128, null, 2)};\nconst ROOM_LOCATIONS = ${JSON.stringify(staticData.classroomLocations, null, 2)};\n`;
fs.writeFileSync('../js/data.js', fileContent);

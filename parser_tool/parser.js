const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');
const dictionaries = require('./dictionaries');
const staticData = require('./static_data');

const allTeachers = { ...(dictionaries.teachers62 || {}), ...(dictionaries.teachers128 || {}) };
const sortedTeacherCodes = Object.keys(allTeachers).sort((a, b) => b.length - a.length);

const CONFIG = { sheetIndex: 0 };

function getSubjectDict(semester) {
    return dictionaries[`subjectsSem${semester}`] || {};
}

// Known Sem 4 elective codes mapped to canonical course code & category
const SEM4_ELECTIVE_LOOKUP = {
    // HSS-1 (short codes used in timetable grid + full codes)
    "HS332": { category: "hss1", code: "16B1NHS332" },
    "16B1NHS332": { category: "hss1", code: "16B1NHS332" },
    "HS431": { category: "hss1", code: "15B1NHS431" },
    "15B1NHS431": { category: "hss1", code: "15B1NHS431" },
    "HS435": { category: "hss1", code: "15B1NHS435" },
    "15B1NHS435": { category: "hss1", code: "15B1NHS435" },
    "23HS211": { category: "hss1", code: "23B12HS211" },
    "23B12HS211": { category: "hss1", code: "23B12HS211" },
    "27HS211": { category: "hss1", code: "27B12HS211" },
    "27B12HS211": { category: "hss1", code: "27B12HS211" },
    "HS212": { category: "hss1", code: "24B12HS212" },
    "24B12HS212": { category: "hss1", code: "24B12HS212" },
    "24HS213": { category: "hss1", code: "24B12HS213" },
    "24B12HS213": { category: "hss1", code: "24B12HS213" },
    "HS433": { category: "hss1", code: "16B1NHS433" },
    "16B1NHS433": { category: "hss1", code: "16B1NHS433" },
    "27HS212": { category: "hss1", code: "27B12HS212" },
    "27B12HS212": { category: "hss1", code: "27B12HS212" },
    "27HS213": { category: "hss1", code: "27B12HS213" },
    "27B12HS213": { category: "hss1", code: "27B12HS213" },
    "HS214": { category: "hss1", code: "27B12HS214" },
    "27B12HS214": { category: "hss1", code: "27B12HS214" },
    "HS215": { category: "hss1", code: "27B12HS215" },
    "27B12HS215": { category: "hss1", code: "27B12HS215" },
    "HS216": { category: "hss1", code: "27B12HS216" },
    "27B12HS216": { category: "hss1", code: "27B12HS216" },

    // DE-1 (all Sem 4 branches; CSE lab codes map to their parent DE-1 lecture code)
    "12BT311": { category: "de1", code: "21B12BT311" },
    "21B12BT311": { category: "de1", code: "21B12BT311" },
    "12BT211": { category: "de1", code: "25B12BT211" },
    "25B12BT211": { category: "de1", code: "25B12BT211" },
    "25B12MA223": { category: "de1", code: "25B12MA223" },
    "25B12MA222": { category: "de1", code: "25B12MA222" },
    "27B12MA211": { category: "de1", code: "27B12MA211" },
    "15B11EC313": { category: "de1", code: "15B11EC313" },
    "17B1NEC735": { category: "de1", code: "17B1NEC735" },
    "25B12EC211": { category: "de1", code: "25B12EC211" },
    "20B12EC211": { category: "de1", code: "20B12EC211" },
    "25B32EC211": { category: "de1", code: "25B32EC211" },
    "25B32EC212": { category: "de1", code: "25B32EC212" },
    "27B18ME211": { category: "de1", code: "27B18ME211" },
    "27B18ME212": { category: "de1", code: "27B18ME212" },
    "27B12CS211": { category: "de1", code: "27B12CS211" },
    "27B16CS211": { category: "de1", code: "27B12CS211" },
    "25B12CS211": { category: "de1", code: "25B12CS211" },
    "25B16CS211": { category: "de1", code: "25B12CS211" },
    "27B12CS212": { category: "de1", code: "27B12CS212" },
    "27B16CS212": { category: "de1", code: "27B12CS212" },
    "27B12CS213": { category: "de1", code: "27B12CS213" },
    "27B16CS213": { category: "de1", code: "27B12CS213" },
    "25B12CS212": { category: "de1", code: "25B12CS212" },
    "25B16CS212": { category: "de1", code: "25B12CS212" },

    // Sem 4 Minor Degrees (optional 3rd row)
    "24B11CS242": { category: "minor", code: "24B11CS242", eligibleLetters: ["A", "C", "D"] }, // AI & ML Minor
    "24B15CS244": { category: "minor", code: "24B11CS242", eligibleLetters: ["A", "C", "D"] },
    "24B11CS243": { category: "minor", code: "24B11CS243", eligibleLetters: ["A", "C", "D"] }, // DA Minor
    "24B15CS245": { category: "minor", code: "24B11CS243", eligibleLetters: ["A", "C", "D"] },
    "24B12PH211": { category: "minor", code: "24B12PH211", eligibleLetters: ["A", "B", "C", "D", "G"] }, // Quantum Tech Minor
    "17BT212": { category: "minor", code: "25B11BT212", eligibleLetters: ["A", "B", "C", "D", "G"] }, // Bioinformatics Minor
    "11BT211": { category: "minor", code: "25B11BT212", eligibleLetters: ["A", "B", "C", "D", "G"] }
};

function parseTimeHeader(text) {
    if (!text) return null;
    let cleaned = text.toString().toUpperCase().replace(/\s+/g, '').replace(/[–—]/g, '-').replace(/\./g, ':').replace(/12NOON/g, '12').replace(/NOON/g, '12');
    
    // Reject if it looks like class data (contains parentheses or slashes)
    if (cleaned.includes('(') || cleaned.includes('/')) return null;
    if (!cleaned.includes('-') || !/\d/.test(cleaned)) return null;

    // Remove any minutes (e.g. ":00", ":50")
    cleaned = cleaned.replace(/:\d{1,2}/g, '');
    
    // Now it should look like "1PM-1PM" or "9-9AM"
    const rangeMatch = cleaned.match(/^(\d{1,2})(AM|PM)?-(\d{1,2})(AM|PM)?$/);
    if (!rangeMatch) return null;
    
    let startHour = parseInt(rangeMatch[1], 10);
    let startAmPm = rangeMatch[2];
    let endHour = parseInt(rangeMatch[3], 10);
    let endAmPm = rangeMatch[4];
    
    let ampm = endAmPm || startAmPm; // Fallback to end AM/PM if available
    
    if (ampm === 'PM') {
        if (endHour < 12) endHour += 12;
        if (startHour <= 6) startHour += 12;
    } else if (ampm === 'AM') {
        // AM logic
    } else {
        if (startHour >= 1 && startHour <= 6) startHour += 12;
    }
    
    if (startHour >= 8 && startHour <= 18) return startHour;
    return null;
}

const DAY_MAP = {
    "MON": 1, "MONDAY": 1,
    "TUE": 2, "TUES": 2, "TUESDAY": 2,
    "WED": 3, "WEDNESDAY": 3,
    "THU": 4, "THUR": 4, "THURSDAY": 4,
    "FRI": 5, "FRIDAY": 5,
    "SAT": 6, "SATURDAY": 6
};

// Detect day from cell text
function detectDay(text) {
    if (!text) return null;
    const cleaned = text.toString().toUpperCase().trim();
    for (const [key, val] of Object.entries(DAY_MAP)) {
        if (cleaned === key || cleaned.startsWith(key)) return val;
    }
    return null;
}

// === BATCH EXPANSION: e.g. "A1-A4" -> ["A1","A2","A3","A4"] ===
function expandBatches(batchString) {
    let spaced = batchString.replace(/(\d)\s+([A-Za-z])/g, '$1,$2').replace(/(\d)([A-Za-z])/g, '$1,$2');
    const parts = spaced.split(/[,+]/).map(s => s.trim()).filter(s => s);
    
    // Backward propagate prefixes (e.g. ['21', 'F22'] -> ['F21', 'F22'])
    let currentPrefix = '';
    for (let i = parts.length - 1; i >= 0; i--) {
        let m = parts[i].match(/^([A-Za-z]+)(.*)$/i);
        if (m) {
            currentPrefix = m[1];
        } else if (currentPrefix) {
            parts[i] = currentPrefix + parts[i];
        }
    }

    const expanded = [];
    
    let lastPrefix = '';

    parts.forEach(part => {
        if (part.includes('-')) {
            const [start, end] = part.split('-').map(s => s.trim());
            const matchStart = start.match(/^([A-Za-z]*)(\d+)$/i);
            const matchEnd = end.match(/^([A-Za-z]*)(\d+)$/i);
            
            if (matchStart && matchEnd) {
                let prefix = matchStart[1] || lastPrefix;
                if (prefix) lastPrefix = prefix; // remember it
                
                const endPrefix = matchEnd[1] || prefix;
                
                if (prefix.toUpperCase() === endPrefix.toUpperCase()) {
                    const startNum = parseInt(matchStart[2], 10);
                    const endNum = parseInt(matchEnd[2], 10);
                    
                    // Sub-batch rotation notation like "A16-2" or "A15-1" (not a range)
                    if (!matchEnd[1] && startNum > endNum && endNum <= 9) {
                        expanded.push(`${prefix}${startNum}__G${endNum}`);
                    } else if (startNum <= endNum && (endNum - startNum) < 20) {
                        for (let i = startNum; i <= endNum; i++) expanded.push(`${prefix}${i}`);
                    } else expanded.push(`${prefix}${matchStart[2]}-${endPrefix}${matchEnd[2]}`);
                } else expanded.push(part);
            } else expanded.push(part);
        } else {
            // It's a single item like "B11" or "12"
            const matchSingle = part.match(/^([A-Za-z]*)(\d+)$/i);
            if (matchSingle) {
                let prefix = matchSingle[1];
                if (prefix) {
                    lastPrefix = prefix; // update prefix
                } else {
                    prefix = lastPrefix; // inherit prefix
                }
                
                if (prefix) {
                    expanded.push(`${prefix}${matchSingle[2]}`);
                } else {
                    expanded.push(part); // fallback
                }
            } else {
                expanded.push(part);
            }
        }
    });
    return expanded;
}

// Parse an elective cell (HSS-1 / DE-1) preserving exact batch group, rooms, and teachers
function parseElectiveCell(rawText, semester, day, startHour, duration) {
    if (!rawText || typeof rawText !== 'string' || semester != 4) return null;
    const text = rawText.replace(/\r?\n/g, ' ').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
    const match = text.match(/^([^()]+)\(\s*([^)]+)\s*\)\s*[-/\s]*([^/]+?)\s*(?:\/+\s*(.*))?$/i);
    if (!match) return null;

    const rawSubject = match[2].trim().toUpperCase();
    const elecMeta = SEM4_ELECTIVE_LOOKUP[rawSubject];
    if (!elecMeta) return null;

    let batchPart = match[1].trim().toUpperCase();
    let type = 'LEC';
    if (batchPart.startsWith('T')) type = 'TUT';
    else if (batchPart.startsWith('P')) type = 'LAB';
    else if (batchPart.startsWith('L')) type = 'LEC';

    // Strip L/T/P prefix cleanly
    let cleanBatchSpec = batchPart.replace(/^[LTP]\s*/i, '').trim();
    // Fix stray typos seen in Sem 4 Excel: "B14:1", "B1-B6 4", "B6- B7"
    cleanBatchSpec = cleanBatchSpec
        .replace(/:\d+/g, '')
        .replace(/\s+\d+$/g, '')
        .replace(/-\s+/g, '-')
        .replace(/\s+-/g, '-')
        .trim();

    let roomPart = match[3].replace(/^[-/\s]+/, '').replace(/[-/\s]+$/, '').trim();
    let teacherPart = match[4] ? match[4].replace(/^[-/\s]+/, '').replace(/[-/\s]+$/, '').trim() : 'TBA';

    // Handle fused room+teacher e.g. "FF7DEP"
    if (teacherPart === 'TBA' && roomPart) {
        for (const tCode of sortedTeacherCodes) {
            if (roomPart.toUpperCase().endsWith(tCode) && roomPart.length > tCode.length) {
                if (roomPart.toUpperCase().endsWith('LAB') && tCode === 'AB') continue;
                teacherPart = tCode;
                roomPart = roomPart.slice(0, -tCode.length).replace(/[-/\s]+$/, '').trim();
                break;
            }
        }
    }

    // Normalize rooms like "CL1,2,3" -> "CL1,CL2,CL3"
    let roomTokens = roomPart.split(',').map(s => s.trim()).filter(Boolean);
    let lastRoomPrefix = '';
    roomTokens = roomTokens.map(r => {
        const m = r.match(/^([A-Za-z]+)?(.*)$/);
        if (m && m[1]) lastRoomPrefix = m[1];
        return ((m && m[1]) ? m[1] : lastRoomPrefix) + (m ? m[2] : r);
    });

    const teacherTokens = teacherPart === 'TBA'
        ? ['TBA']
        : teacherPart.split(/[,/\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean);

    if (elecMeta.category === 'minor') {
        // Minor cells can have formats like:
        // "Lminor(24B11CS242)-FF5/PAG", "Lminor(24B12PH211) /AAM/FF6",
        // "Lminor(24B11CS243)-/DPA", "PMinorC1-C3(11BT211)---BIOINFO/VIP"
        const minorRoomRe = /^(CL|CR|TR|TS|G|F|FF|PL|MCL|BIOINFO|LAB)\d*/i;
        if (roomPart === '' && teacherPart && teacherPart !== 'TBA') {
            roomPart = 'TBA';
        } else if (roomPart && teacherPart === 'TBA' && !minorRoomRe.test(roomPart)) {
            // Handle missing room where leading "-/" was stripped, e.g. "Lminor(24B11CS243)-/DPA"
            teacherPart = roomPart;
            roomPart = 'TBA';
        } else if (roomPart && teacherPart && teacherPart !== 'TBA') {
            // Fix swapped teacher/room e.g. "Lminor(24B12PH211) /AAM/FF6"
            if (!minorRoomRe.test(roomPart) && minorRoomRe.test(teacherPart)) {
                const tmp = roomPart;
                roomPart = teacherPart;
                teacherPart = tmp;
            }
        }
        if (roomPart === '') roomPart = 'TBA';

        // Recompute tokens after possible swap
        roomTokens = roomPart.split(',').map(s => s.trim()).filter(Boolean);
        const mTeacherTokens = teacherPart === 'TBA'
            ? ['TBA']
            : teacherPart.split(/[,/\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean);

        // Determine eligible batches for minor
        const explicitMatch = cleanBatchSpec.match(/([A-Z]\d{1,2}(?:-[A-Z]?\d{1,2})?)/);
        let mBatchLetters = elecMeta.eligibleLetters || null;
        let mExplicitBatches = null;
        if (explicitMatch) {
            mBatchLetters = null;
            mExplicitBatches = expandBatches(explicitMatch[1])
                .map(b => b.replace(/__G\d+$/, '').trim().toUpperCase())
                .filter(b => /^[A-Z]\d{1,2}$/.test(b));
        }

        return {
            semester: semester,
            category: 'minor',
            code: elecMeta.code,
            rawSubject: rawSubject,
            type: type,
            day: day,
            start: startHour,
            duration: duration,
            room: roomTokens.join(',') || 'TBA',
            teacher: mTeacherTokens.join(',') || 'TBA',
            batchSpec: cleanBatchSpec,
            batchLetters: mBatchLetters,
            explicitBatches: mExplicitBatches
        };
    }

    // Determine whether batchSpec is letter-group pool (e.g., "ABC", "B", "A,B,C", "BCDG") or explicit batches
    let batchLetters = null;
    let explicitBatches = null;
    const strippedAlpha = cleanBatchSpec.replace(/[\s,]+/g, '');
    if (/^[A-Z]+$/.test(strippedAlpha)) {
        batchLetters = [...new Set(strippedAlpha.split(''))];
    } else {
        // Normalize ranges like "B1-3" or "B1-B4, B11-B12, B14, B6-B7, B9 C1-C3, D1 A1,A4"
        const spaced = cleanBatchSpec
            .replace(/(\d)\s+([A-Za-z])/g, '$1,$2')
            .replace(/(\d)([A-Za-z])/g, '$1,$2');
        const expanded = expandBatches(spaced);
        explicitBatches = expanded
            .map(b => b.replace(/__G\d+$/, '').trim().toUpperCase())
            .filter(b => /^[A-Z]\d{1,2}$/.test(b));
    }

    return {
        semester: semester,
        category: elecMeta.category,
        code: elecMeta.code,
        rawSubject: rawSubject,
        type: type,
        day: day,
        start: startHour,
        duration: duration,
        room: roomTokens.join(',') || 'TBA',
        teacher: teacherTokens.join(',') || 'TBA',
        batchSpec: cleanBatchSpec,
        batchLetters: batchLetters,
        explicitBatches: explicitBatches
    };
}

// === PARSE A SINGLE CELL's TEXT ===
function parseCellString(rawText, semester) {
    if (!rawText || typeof rawText !== 'string') return [];
    
    let text = rawText.replace(/\r?\n/g, ' ').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
    
    // Fix missing opening parenthesis for subject codes (e.g., "PC1BT373)" -> "PC1(BT373)")
    text = text.replace(/(^|\s)([^()]+?\d{3}[A-Z]?)\)/gi, (match, space, content) => {
        let fixed = content.replace(/([A-Z]{2}\d{3}[A-Z]?)$/i, '($1');
        if (fixed === content) return match;
        return space + fixed + ')';
    });

    // Skip cells that are clearly headers/junk (day names, time slots, "LEGEND", etc.)
    const upperText = text.toUpperCase();
    if (/^(MON|TUE|WED|THU|FRI|SAT|SUN|LEGEND|BACKLOG|PROBABILITY AND|NOTE|MINOR)/i.test(upperText)) return [];
    if (/^\d{1,2}-\d{1,2}(AM|PM)?$/i.test(text.replace(/\s/g, ''))) return []; // skip time-only cells
    
    // Lookahead Regex: Splits when two classes share the same cell
    const entries = text.match(/[A-Z0-9,+\- ]+\(\s*[^)]+\s*\).*?(?=\s+[A-Z]{1,3}\d{1,2}[A-Z0-9,+\- ]*\(\s*[^)]+\s*\)|$)/gi);
    
    if (!entries) return [];

    const results = [];

    entries.forEach(entry => {
        // Match: BATCHES(SUBJECT)-ROOM/TEACHER
        // We use \/ as the separator between room and teacher to avoid splitting by comma prematurely
        const match = entry.match(/^([^()]+)\s*\(\s*([^)]+)\s*\)\s*[-/\s]*([^/]+?(?:\/[^/]+?\([^)]+\))*)(?:\s*\/+\s*(.*))?$/i);     
        
        if (!match) return;

        let batchPart = match[1].replace(/-+$/, '').trim();
        let subjectPart = match[2].trim();
        let roomPart = match[3].replace(/^[-/\s]+/, '').replace(/[-/\s]+$/, '').trim();
        let teacherPart = match[4] ? match[4].replace(/^[-/\s]+/, '').replace(/[-/\s]+$/, '').trim() : "TBA";
        
        // Dictionary-assisted splitting if no explicit slash was found and teacher is TBA
        if (teacherPart === "TBA") {
            let extractedTeachers = [];
            let cleanRooms = [];
            
            // Split roomPart by comma to handle multiple combined blocks
            let tempParts = roomPart.split(',').map(s => s.trim()).filter(s => s);
            
            tempParts.forEach(part => {
                let foundTeacher = null;
                for (const tCode of sortedTeacherCodes) {
                    if (part.toUpperCase().endsWith(tCode) && part.length > tCode.length) {
                        // Prevent slicing "LAB" into room "L" and teacher "AB"
                        if (part.toUpperCase().endsWith("LAB") && tCode === "AB") {
                            continue;
                        }

                        foundTeacher = tCode;
                        cleanRooms.push(part.slice(0, -tCode.length).trim());
                        extractedTeachers.push(tCode);
                        break;
                    }
                }
                if (!foundTeacher) {
                    let regexSplit = part.match(/^(.*?(?:\d|\)))\s*([A-Z]{2,4})$/i);
                    if (regexSplit && !['LAB', 'TUT', 'LEC'].includes(regexSplit[2].toUpperCase())) {
                        cleanRooms.push(regexSplit[1].trim());
                        extractedTeachers.push(regexSplit[2].trim().toUpperCase());
                    } else {
                        cleanRooms.push(part);
                    }
                }
            });
            
            if (extractedTeachers.length > 0) {
                roomPart = cleanRooms.join(',');
                teacherPart = extractedTeachers.join(',');
            }
        }
        if (!teacherPart) teacherPart = "TBA";
        
        let type = 'LEC';
        let cleanBatches = batchPart.toUpperCase();
        
        let subjectDict = getSubjectDict(semester);
        let subjectTitle = subjectDict && subjectDict[subjectPart] ? subjectDict[subjectPart].toUpperCase() : "";
        
        if (cleanBatches.startsWith('T')) type = 'TUT';
        else if (cleanBatches.startsWith('P')) type = 'LAB';
        else if (cleanBatches.startsWith('L')) type = 'LEC';
        else if (subjectPart.toUpperCase().includes('LAB') || subjectTitle.includes('LAB')) type = 'LAB';

        // Strip the L, T, P prefix
        cleanBatches = cleanBatches.replace(/^[LTP](?=[A-Z0-9])/i, '').trim();

        const rawBatchesList = expandBatches(cleanBatches);
        const numBatches = rawBatchesList.length;

        // --- Distribute Rooms ---
        let roomPartsRaw = roomPart.split(',').map(s => s.trim()).filter(s => s);
        let roomParts = [];
        let lastRoomPrefix = '';
        roomPartsRaw.forEach(r => {
            let m = r.match(/^([A-Za-z]+)?(.*)$/);
            if (m && m[1]) lastRoomPrefix = m[1];
            roomParts.push((m && m[1] ? m[1] : lastRoomPrefix) + (m ? m[2] : r));
        });
        
        let chunkedRooms = [];
        if (roomParts.length === 1) {
            for (let i = 0; i < numBatches; i++) chunkedRooms.push(roomParts[0]);
        } else if (roomParts.length >= numBatches && numBatches > 1) {
            for (let i = 0; i < numBatches; i++) {
                if (i === numBatches - 1) {
                    chunkedRooms.push(roomParts.slice(i).join(','));
                } else {
                    chunkedRooms.push(roomParts[i]);
                }
            }
        } else {
            for (let i = 0; i < numBatches; i++) chunkedRooms.push(roomParts.join(','));
        }

        // --- Distribute Teachers ---
        let teacherPartsRaw = teacherPart === "TBA" ? ["TBA"] : teacherPart.split(/[,/\s]+/).map(s => s.trim()).filter(s => s);
        let chunkedTeachers = [];
        if (teacherPartsRaw.length === 1) {
            for (let i = 0; i < numBatches; i++) chunkedTeachers.push(teacherPartsRaw[0]);
        } else if (teacherPartsRaw.length >= numBatches && numBatches > 1) {
            const baseSize = Math.floor(teacherPartsRaw.length / numBatches);
            const remainder = teacherPartsRaw.length % numBatches;
            let offset = 0;
            for (let i = 0; i < numBatches; i++) {
                let size = baseSize + (i >= numBatches - remainder ? 1 : 0);
                chunkedTeachers.push(teacherPartsRaw.slice(offset, offset + size).join(','));
                offset += size;
            }
        } else {
            for (let i = 0; i < numBatches; i++) chunkedTeachers.push(teacherPartsRaw.join(','));
        }
        
        rawBatchesList.forEach((b, index) => {
            let subBatch = null;
            let rawB = b.trim().toUpperCase();
            const subMatch = rawB.match(/^([A-Z]\d{1,2})__G(\d+)$/);
            if (subMatch) {
                rawB = subMatch[1];
                subBatch = subMatch[2];
            }
            let finalBatch = rawB;
            
            // VALIDATION: batch must match pattern like A1, B12, C3, D1, G1, etc.
            // Must start with a letter and end with 1-2 digits, total length 2-3
            if (!/^[A-Z]\d{1,2}$/.test(finalBatch)) return;
            
            const item = {
                rawBatch: finalBatch,
                type: type,
                subject: subjectPart,
                room: chunkedRooms[index] || roomPart,
                teacher: chunkedTeachers[index] || teacherPart
            };
            if (subBatch) item.subBatch = subBatch;
            results.push(item);
        });
    });

    // === SECOND LEVEL PARSING ===
    // Go through the extracted results and detect misarrangements (be "the eyes")
    const teacherCodes = Object.keys(allTeachers);
    const roomCodes = Object.keys(staticData.classroomLocations || {});
    
    let finalResults = [];
    results.forEach(res => {
        let isMisarranged = false;
        
        let tTokens = res.teacher.split(/[,/\s()]+/).map(t => t.trim().toUpperCase()).filter(t => t);
        let rTokens = res.room.split(/[,/\s()]+/).map(t => t.trim().toUpperCase()).filter(t => t);

        // Check if teacher field contains a room (ignore ambiguous BT)
        if (tTokens.some(t => (roomCodes.includes(t) && !/^BT\d{1,3}$/.test(t)) || /^(CL|CR|TR|TS|G|F|FF|PL|MCL|LAB)\d{1,3}$/.test(t))) {
            isMisarranged = true;
        }
        
        // Check if room field contains a teacher (ignore ambiguous BT)
        if (rTokens.some(r => (teacherCodes.includes(r) && !/^BT\d{1,3}$/.test(r)) || /^NF\d{1,3}$/.test(r))) {
            isMisarranged = true;
        }

        if (isMisarranged) {
            // Re-parse the text for this entry using token classification to fix the misarrangement
            let combinedString = `${res.rawBatch} ${res.subject} ${res.room} ${res.teacher}`;
            let corrected = parseCellStringTokens(combinedString, semester, [res.rawBatch], res.type);
            if (corrected.length > 0) {
                finalResults.push(...corrected);
            } else {
                finalResults.push(res);
            }
        } else {
            finalResults.push(res);
        }
    });

    if (finalResults.length === 0) {
        return parseCellStringTokens(rawText, semester);
    }

    return finalResults;
}

const isInsideMerge = (r, c, merges) => {
    return merges.find(m => r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c);
};

function parseSingleFile(filePath, semester, series) {
    console.log(`📂 Reading: ${filePath}...`);
    
    const workbook = XLSX.readFile(filePath);
    const sheetName = workbook.SheetNames[CONFIG.sheetIndex];
    const sheet = workbook.Sheets[sheetName];

    const range = XLSX.utils.decode_range(sheet['!ref']);
    const merges = sheet['!merges'] || [];

    const results = [];
    const electiveResults = [];
    let currentDay = null;
    let colToStartHour = {};
    let prevRowBlank = false;

    for (let R = 0; R <= range.e.r; ++R) {
        // 1. Check if this row is a time header row
        let matchesInRow = 0;
        let tempMap = {};
        for (let C = 1; C <= range.e.c; ++C) {
            const cell = sheet[XLSX.utils.encode_cell({ r: R, c: C })];
            if (cell && cell.v) {
                const hour = parseTimeHeader(cell.v.toString().trim());
                if (hour !== null) {
                    matchesInRow++;
                    tempMap[C] = hour;
                }
            }
        }
        
        if (matchesInRow >= 3) {
            colToStartHour = tempMap;
            // Also check if day is in column 0 of this row
            const dayCell = sheet[XLSX.utils.encode_cell({ r: R, c: 0 })];
            if (dayCell && dayCell.v) {
                const dayVal = detectDay(dayCell.v.toString());
                if (dayVal !== null) {
                    currentDay = dayVal;
                }
            }
            console.log(`   ⏰ Time header found at row ${R}, columns mapped: ${JSON.stringify(colToStartHour)}`);
            prevRowBlank = false;
            continue; // Skip processing this row as data
        }

        // 2. Stop if we reach LEGEND or Short Name legend header, and check for day changes
        const col0Cell = sheet[XLSX.utils.encode_cell({ r: R, c: 0 })];
        const col1Cell = sheet[XLSX.utils.encode_cell({ r: R, c: 1 })];
        if (col1Cell && col1Cell.v && col1Cell.v.toString().trim().toUpperCase() === 'SHORT NAME') {
            break;
        }
        if (col0Cell && col0Cell.v) {
            const text = col0Cell.v.toString().toUpperCase();
            if (text.includes('LEGEND')) break;
            
            // Check for new day
            const dayVal = detectDay(text);
            if (dayVal !== null) {
                currentDay = dayVal;
            }
        } else if (prevRowBlank && Object.keys(colToStartHour).length > 0) {
            // Handle Excel sheets where a merged day label starts 1 row below a blank separator
            const nextCol0 = sheet[XLSX.utils.encode_cell({ r: R + 1, c: 0 })];
            if (nextCol0 && nextCol0.v) {
                const nextDay = detectDay(nextCol0.v.toString());
                if (nextDay !== null && nextDay !== currentDay) {
                    currentDay = nextDay;
                }
            }
        }

        let rowHasContent = false;
        for (let C = 0; C <= range.e.c; ++C) {
            const c = sheet[XLSX.utils.encode_cell({ r: R, c: C })];
            if (c && c.v !== undefined && c.v.toString().trim() !== '') {
                rowHasContent = true;
                break;
            }
        }
        prevRowBlank = !rowHasContent;



        // 3. Extract class data
        if (!currentDay || Object.keys(colToStartHour).length === 0) continue;

        for (let C = 1; C <= range.e.c; ++C) {
            const startHour = colToStartHour[C];
            if (!startHour) continue; // Not a designated time column

            const mergeObj = isInsideMerge(R, C, merges);
            if (mergeObj && (mergeObj.s.r !== R || mergeObj.s.c !== C)) continue; // Skip cells that are merged but not the top-left one

            const cell = sheet[XLSX.utils.encode_cell({ r: R, c: C })];
            if (cell && cell.v) {
                let duration = 1;
                if (mergeObj) {
                    const mappedCols = Object.keys(colToStartHour).map(Number).sort((a,b)=>a-b);
                    let sH = colToStartHour[mergeObj.s.c];
                    let eC = mappedCols.slice().reverse().find(c => c <= mergeObj.e.c);
                    let eH = eC ? colToStartHour[eC] : null;
                    if (sH && eH) {
                        duration = (eH - sH) + 1;
                    }
                }
                
                let cellString = cell.v.toString();

                // Route Sem 4 DE-1 / HSS-1 / Minor electives into separate elective collection
                if (semester == 4) {
                    const elecEntry = parseElectiveCell(cellString, semester, currentDay, startHour, duration);
                    if (elecEntry) {
                        electiveResults.push({ ...elecEntry, series });
                        continue;
                    }
                }
                if (/minor/i.test(cellString)) continue; // Ignore any unrecognized minor note

                let parsedDataList = parseCellString(cellString, semester);

                // --- Incomplete Split Cell Fix ---
                let isPotentiallyIncomplete = parsedDataList.length === 0 || parsedDataList.some(d => d.room === "TBA" || d.teacher === "TBA") || cellString.trim().endsWith('-');
                
                if (isPotentiallyIncomplete) {
                    let nextCell = sheet[XLSX.utils.encode_cell({ r: R + 1, c: C })];
                    if (nextCell && nextCell.v) {
                        let nextString = nextCell.v.toString();
                        let nextParsed = parseCellString(nextString, semester);
                        
                        // If the cell directly below is NOT a valid standalone class
                        if (nextParsed.length === 0) {
                            let combinedString = cellString + " " + nextString;
                            let combinedParsed = parseCellString(combinedString, semester);
                            
                            if (combinedParsed.length > 0) {
                                let currentTBA = parsedDataList.length === 0 ? 999 : parsedDataList.reduce((acc, d) => acc + (d.room === 'TBA' ? 1 : 0) + (d.teacher === 'TBA' ? 1 : 0), 0);
                                let combinedTBA = combinedParsed.reduce((acc, d) => acc + (d.room === 'TBA' ? 1 : 0) + (d.teacher === 'TBA' ? 1 : 0), 0);
                                
                                if (combinedTBA < currentTBA || (combinedTBA === currentTBA && combinedParsed.length >= parsedDataList.length)) {
                                    parsedDataList = combinedParsed;
                                }
                            }
                        }
                    }
                }
                parsedDataList.forEach(parsedData => {
                    let finalDuration = duration;
                    if (parsedData.subject.toUpperCase().includes('GE111')) {
                        finalDuration = 3;
                    }

                    const out = {
                        day: currentDay,
                        start: startHour,
                        duration: finalDuration,
                        batch: parsedData.rawBatch,
                        type: parsedData.type,
                        subject: parsedData.subject,
                        room: parsedData.room,
                        teacher: parsedData.teacher,
                        series: series
                    };
                    if (parsedData.subBatch) out.subBatch = parsedData.subBatch;
                    results.push(out);
                });
            }
        }
    }
    return { core: results, electives: electiveResults };
}

// === MAIN ===
function main() {
    const rawDataDir = path.join(__dirname, '../raw_data');
    let filesToParse = [];

    function findFiles(dir) {
        if (!fs.existsSync(dir)) return;
        const items = fs.readdirSync(dir);
        items.forEach(item => {
            const fullPath = path.join(dir, item);
            if (!fs.statSync(fullPath).isDirectory()) {
                const lowerItem = item.toLowerCase();
                // Accept new naming: {sem}-{batch}.xlsx e.g. 1-62.xlsx, 1-128.xlsx, 3-62.xlsx
                // Also keep legacy naming: 62.xlsx, 128.xlsx, 1.xlsx
                if (/^\d+-\d+\.xlsx$/.test(lowerItem) || lowerItem === '62.xlsx' || lowerItem === '128.xlsx' || lowerItem === '1.xlsx') {
                    filesToParse.push(fullPath);
                } else if (lowerItem.endsWith('.xlsx') && !lowerItem.startsWith('~$')) {
                    console.warn(`   ⚠️ Skipping unrecognized filename "${item}" (expected "{sem}-{series}.xlsx", e.g. 4-128.xlsx, 6-62.xlsx)`);
                }
            }
        });
    }

    findFiles(rawDataDir);
    let combinedSchedule = [];
    let combinedElectives = [];

    if (filesToParse.length === 0) {
        console.log("❌ ERROR: No timetable files found in raw_data!");
        return;
    }

    filesToParse.forEach(filePath => {
        try {
            const basename = path.basename(filePath).toLowerCase();
            let semester = 3;
            let series = "62"; // Default

            // New naming convention: {sem}-{batch}.xlsx → extract semester and series from filename
            const semMatch = basename.match(/^(\d+)-(\d+)\.xlsx$/);
            if (semMatch) {
                semester = parseInt(semMatch[1], 10);
                series = semMatch[2]; // e.g. "62" or "128"
            } else if (basename === '1.xlsx') {
                semester = 1;
            } else if (basename === '128.xlsx') {
                series = "128";
            }

            let parsed = parseSingleFile(filePath, semester, series);
            let fileData = parsed.core || [];
            let fileElectives = parsed.electives || [];
            if (fileData.length > 0) {
                fileData.forEach(entry => entry.semester = semester);
                combinedSchedule = combinedSchedule.concat(fileData);
                console.log(`   ✅ Extracted ${fileData.length} core entries from ${path.basename(filePath)}`);
            }
            if (fileElectives.length > 0) {
                combinedElectives = combinedElectives.concat(fileElectives);
                console.log(`   🎯 Extracted ${fileElectives.length} elective slot entries from ${path.basename(filePath)}`);
            }
        } catch (err) {
            console.error(`   ❌ ERROR parsing file ${filePath}:`, err.message);
        }
    });

    // --- DEDUPLICATOR ---
    const uniqueClasses = new Map();
    combinedSchedule.forEach(entry => {
        const uniqueKey = `${entry.semester}-${entry.series || '62'}-${entry.batch}-${entry.day}-${entry.start}-${entry.subject}-${entry.room}-${entry.type}-${entry.subBatch || ''}`;
        if (!uniqueClasses.has(uniqueKey)) {
            uniqueClasses.set(uniqueKey, entry);
        }
    });

    const finalCleanSchedule = Array.from(uniqueClasses.values());

    // Always write parsed_electives.json so generate_data.js stays deterministic
    fs.writeFileSync(path.join(__dirname, 'parsed_electives.json'), JSON.stringify(combinedElectives, null, 2));

    if (finalCleanSchedule.length > 0) {
        fs.writeFileSync(path.join(__dirname, 'parsed_output.json'), JSON.stringify(finalCleanSchedule, null, 2));
        console.log(`\n🎉 Success! Final master count: ${finalCleanSchedule.length}`);
        
        // Summary per batch
        const batchCounts = {};
        finalCleanSchedule.forEach(e => {
            batchCounts[e.batch] = (batchCounts[e.batch] || 0) + 1;
        });
        const sortedBatches = Object.keys(batchCounts).sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
        console.log('\n📊 Entries per batch:');
        sortedBatches.forEach(b => console.log(`   ${b}: ${batchCounts[b]}`));
        
        // Summary per day
        const dayCounts = {};
        finalCleanSchedule.forEach(e => {
            dayCounts[e.day] = (dayCounts[e.day] || 0) + 1;
        });
        console.log('\n📊 Entries per day:');
        Object.keys(dayCounts).sort().forEach(d => {
            const dayNames = {1:'MON',2:'TUE',3:'WED',4:'THU',5:'FRI',6:'SAT'};
            console.log(`   ${dayNames[d] || d}: ${dayCounts[d]}`);
        });
    } else {
        console.log("\n❌ No data was extracted.");
    }
}

main();

// === SECOND LEVEL PARSING (TOKEN CLASSIFICATION) ===
function parseCellStringTokens(rawText, semester, knownBatches = [], defaultType = null) {
    if (!rawText || typeof rawText !== 'string') return [];
    
    // Normalize text
    let text = rawText.replace(/\r?\n/g, ' ').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
    
    // Fix missing opening parenthesis for subject codes
    text = text.replace(/(^|\s)([^()]+?\d{3}[A-Z]?)\)/gi, (match, space, content) => {
        let fixed = content.replace(/([A-Z]{2}\d{3}[A-Z]?)$/i, '($1');
        if (fixed === content) return match;
        return space + fixed + ')';
    });
    
    const upperText = text.toUpperCase();
    if (/^(MON|TUE|WED|THU|FRI|SAT|SUN|LEGEND|BACKLOG|PROBABILITY AND|NOTE)/i.test(upperText)) return [];
    if (/^\d{1,2}-\d{1,2}(AM|PM)?$/i.test(text.replace(/\s/g, ''))) return [];

    const ignoreWords = ['TO', 'BE', 'TAUGHT', 'BY', 'FACULTY', 'PROF', 'DR', 'MR', 'MS', 'MRS', 'PROF.', 'DR.', 'MR.', 'MS.', 'MRS.', 'AND', 'III', 'SEM'];
    let tokens = text.split(/[\s()/\-,]+/).filter(t => t.trim() && !ignoreWords.includes(t.toUpperCase()));
    
    // First pass: extract all matches
    let foundBatches = [];
    let foundTeachers = [];
    let foundRooms = [];
    let foundSubjects = [];
    let ambiguousBT = [];

    const teacherCodes = Object.keys({ ...(dictionaries.teachers62 || {}), ...(dictionaries.teachers128 || {}) });
    const roomCodes = Object.keys(staticData.classroomLocations || {});
    const subjectsList = Object.keys(getSubjectDict(semester));

    // Attempt to identify each token
    tokens.forEach(token => {
        let t = token.toUpperCase();
        
        if (knownBatches.includes(t)) {
            foundBatches.push(t);
        } else if (teacherCodes.includes(t) || /^NF\d{1,3}$/.test(t)) {
            foundTeachers.push(t);
        } else if (subjectsList.includes(t)) {
            foundSubjects.push(t);
        } else if (/^BT\d{1,3}$/.test(t)) {
            ambiguousBT.push(t);
        } else if (roomCodes.includes(t) || /^(CL|CR|TR|TS|G|F|FF|PL|MCL|LAB)\d{1,3}$/.test(t)) {
            foundRooms.push(t);
        } else if (/^[A-Z]{1,2}\d{1,3}(-[A-Z]{0,2}\d{1,3})?$/.test(t) && !/^(CL|CR|TR|TS|G|F|FF|PL|MCL)\d/.test(t)) {
            foundBatches.push(t);
        } else {
            let shortCodeMatch = t.match(/[A-Z]{2}\d{3,4}/);
            if (shortCodeMatch && subjectsList.includes(shortCodeMatch[0])) {
                foundSubjects.push(shortCodeMatch[0]);
            } else if (/^[A-Z]{2,4}$/.test(t) && !/^(CL|CR|TR|TS|G|F|FF|PL|MCL|LAB|LT)$/.test(t)) {
                foundTeachers.push(t);
            } else {
                foundRooms.push(t);
            }
        }
    });

    // Resolve ambiguous BT tokens (can be room or teacher)
    ambiguousBT.forEach(bt => {
        if (foundRooms.length === 0) {
            foundRooms.push(bt);
        } else {
            foundTeachers.push(bt);
        }
    });

    if (foundBatches.length === 0 && foundSubjects.length === 0) return [];

    let subject = foundSubjects.length > 0 ? foundSubjects[0] : "UNKNOWN";
    let room = foundRooms.length > 0 ? foundRooms.join(',') : "TBA";
    let teacher = foundTeachers.length > 0 ? foundTeachers.join(',') : "TBA";
    
    let subjectDict = getSubjectDict(semester);
    let subjectTitle = subjectDict && subjectDict[subject] ? subjectDict[subject].toUpperCase() : "";

    let type = defaultType || 'LEC';
    if (subject.includes('LAB') || subjectTitle.includes('LAB') || foundBatches.some(b => b.startsWith('P'))) type = 'LAB';
    else if (!defaultType && foundBatches.some(b => b.startsWith('T'))) type = 'TUT';

    let rawBatchesStr = foundBatches.join(',');
    let cleanBatches = rawBatchesStr.replace(/^[LTP](?=[A-Z0-9])/ig, '').trim();
    
    const expandedBatches = expandBatches(cleanBatches);
    
    let results = [];
    expandedBatches.forEach(b => {
        let finalBatch = b.trim().toUpperCase();
        if (!/^[A-Z]\d{1,2}$/.test(finalBatch)) return;
        results.push({
            rawBatch: finalBatch,
            type: type,
            subject: subject,
            room: room,
            teacher: teacher
        });
    });

    return results;
}

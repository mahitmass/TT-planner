// Removed semester logic
if ("serviceWorker" in navigator) {

  // 1. Listen for the "Reload" command from the Service Worker
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'UPDATE_AVAILABLE') {
      console.log("Update Available Notification Received");
      try {
        // Safely evaluate the new data
        const getNewData = new Function(
          event.data.payload +
          '\nreturn { scheduleMap: typeof scheduleMap !== "undefined" ? scheduleMap : {}, electivesConfig: typeof electivesConfig !== "undefined" ? electivesConfig : {} };'
        );
        const newData = getNewData();
        const newScheduleMap = newData.scheduleMap || {};
        const newElectivesConfig = newData.electivesConfig || {};

        const oldSems = JSON.stringify(Object.keys(typeof scheduleMap !== 'undefined' ? scheduleMap : {}).sort());
        const newSems = JSON.stringify(Object.keys(newScheduleMap).sort());

        const currentSem = Storage.get('selectedSemester', Object.keys(newScheduleMap)[0] || '4');
        const currentBatch = Storage.get('selectedBatch', 'A1');

        const oldBatchSchedule = JSON.stringify((typeof scheduleMap !== 'undefined' ? scheduleMap?.[currentSem]?.[currentBatch] : null) || []);
        const newBatchSchedule = JSON.stringify(newScheduleMap?.[currentSem]?.[currentBatch] || []);

        const oldElec = JSON.stringify((typeof electivesConfig !== 'undefined' ? electivesConfig?.[currentSem] : null) || {});
        const newElec = JSON.stringify(newElectivesConfig?.[currentSem] || {});

        if (oldSems !== newSems || oldBatchSchedule !== newBatchSchedule || oldElec !== newElec) {
          console.log("Timetable update detected. Showing Update button.");
          const updateBtn = document.getElementById('smart-update-btn');
          if (updateBtn) updateBtn.classList.remove('hidden');
        } else {
          console.log("Update is for another batch. Ignoring silently.");
        }
      } catch (err) {
        console.error("Failed to parse new schedule data", err);

      }
    } else if (event.data && event.data.type === 'FORCE_RELOAD') {
      console.log("Force Update Triggered");
      window.location.reload();
    }
  });

  // 2. Listen for a new Service Worker taking control
  // (This ensures the "Rename Trick" refreshes the page instantly)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    console.log("New Service Worker active. Reloading...");
    window.location.reload();
  });

  // 3. Register the NEW filename
  navigator.serviceWorker.register("./sw.js") // <--- NEW NAME
    .then(reg => {
      // Force a check immediately on load
      reg.update();
      console.log("SW Registered");
    })
    .catch(err => console.log("SW Fail", err));

  // 4. Check connection recovery
  window.addEventListener('online', () => {
    fetch('./js/data.js', { cache: 'no-store' }).catch(() => { });
  });
}
// ================= END SERVICE WORKER SETUP =================
// ==================== ROOM POPUP LOGIC ====================
// Define the global function immediately
window.showRoomPopup = function (event, code) {
  event.stopPropagation();
  let popup = document.getElementById('room-info-popup');

  // Create it if it doesn't exist yet
  if (!popup) {
    popup = document.createElement('div');
    popup.id = 'room-info-popup';
    document.body.appendChild(popup);
  }

  const rooms = (code || '').split(',').map(r => r.trim()).filter(Boolean);
  let location = "Location details not available";

  if (typeof ROOM_LOCATIONS !== 'undefined' && rooms.length > 0) {
    if (rooms.length === 1) {
      location = ROOM_LOCATIONS[rooms[0]] || "Location details not available";
    } else {
      // Preserve first-seen order; group floors by exact building only (never merge same floor across different buildings)
      const buildingOrder = [];
      const buildingFloors = new Map();
      const extras = [];

      rooms.forEach(r => {
        const raw = ROOM_LOCATIONS[r];
        if (!raw) {
          extras.push(`${r}: N/A`);
          return;
        }
        const commaIdx = raw.indexOf(',');
        if (commaIdx === -1) {
          const clean = raw.trim();
          if (!buildingFloors.has(clean)) {
            buildingOrder.push(clean);
            buildingFloors.set(clean, []);
          }
          return;
        }
        const building = raw.slice(0, commaIdx).trim();
        const floor = raw.slice(commaIdx + 1).trim();
        if (!buildingFloors.has(building)) {
          buildingOrder.push(building);
          buildingFloors.set(building, []);
        }
        const floors = buildingFloors.get(building);
        if (floor && !floors.some(f => f.toLowerCase() === floor.toLowerCase())) {
          floors.push(floor);
        }
      });

      const formattedParts = buildingOrder.map(b => {
        const floors = buildingFloors.get(b);
        return floors.length > 0 ? `${b}, ${floors.join(', ')}` : b;
      });
      if (extras.length > 0) formattedParts.push(...extras);
      if (formattedParts.length > 0) location = formattedParts.join(', ');
    }
  }

  popup.innerHTML = `<div><span style="color:var(--accent-color)">${code}:</span> ${location}</div>`;

  const rect = event.currentTarget.getBoundingClientRect();
  const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
  const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;

  popup.style.display = 'block';
  popup.style.top = `${rect.bottom + scrollTop + 8}px`;
  popup.style.left = `${rect.left + scrollLeft}px`;

  // Handle overflow
  if (rect.left + 220 > window.innerWidth) {
    popup.style.left = 'auto';
    popup.style.right = '10px';
  }
};

// Global hider
document.addEventListener('click', () => {
  const popup = document.getElementById('room-info-popup');
  if (popup) popup.style.display = 'none';
});
document.addEventListener('scroll', () => {
  const popup = document.getElementById('room-info-popup');
  if (popup) popup.style.display = 'none';
}, { capture: true });

// ==================== TIMETABLE APPLICATION ====================
const TimetableApp = (function () {
  // ==================== MOBILE BATCH SCROLLER (V3 - Final) ====================
  const BatchScroller = (function () {
    let masterList = [];
    let overlay = null;
    let badge = null;
    let isOpen = false;

    let startY = 0;
    let lastSwitchY = 0;
    let isSwiping = false;

  
  // ==================== SHARED BATCHES HELPER ====================
  // Compress consecutive batch numbers (>=3) into en-dash ranges, e.g. "A1–A5, A7, A8, A10, A15–A18"
  function formatBatchRanges(batches) {
    if (!Array.isArray(batches) || batches.length === 0) return '';
    const unique = [...new Set(batches.map(b => String(b).trim()).filter(Boolean))];
    const parsed = [];
    const other = [];

    unique.forEach(b => {
      const m = b.match(/^([A-Za-z]+)(\d+)$/);
      if (m) {
        parsed.push({ raw: b, prefix: m[1].toUpperCase(), num: parseInt(m[2], 10) });
      } else {
        other.push(b);
      }
    });

    parsed.sort((a, b) => a.prefix.localeCompare(b.prefix) || a.num - b.num);

    const out = [];
    let i = 0;
    while (i < parsed.length) {
      const start = parsed[i];
      let end = start;
      let j = i + 1;
      while (j < parsed.length && parsed[j].prefix === start.prefix && parsed[j].num === end.num + 1) {
        end = parsed[j];
        j++;
      }
      const runLen = j - i;
      if (runLen >= 3) {
        out.push(`${start.prefix}${start.num}–${end.prefix}${end.num}`);
      } else if (runLen === 2) {
        out.push(`${start.raw}, ${end.raw}`);
      } else {
        out.push(start.raw);
      }
      i = j;
    }

    return out.concat(other).join(', ');
  }

  function findSharedBatches(targetClass, ignoreCustomMode = false) {
    if (state.isTeacherMode || state.isRoomMode || (!ignoreCustomMode && state.isCustomMode)) return [];
    if (targetClass.electiveCategory && Array.isArray(targetClass.sharedBatches)) {
      return targetClass.sharedBatches;
    }
    if (!scheduleMap || !scheduleMap[state.currentSemester]) return [];
    
    const semData = scheduleMap[state.currentSemester];
    const shared = [];
    
    const getSeries = (bName) => {
      if (typeof batchSeries !== 'undefined' && batchSeries[state.currentSemester] && batchSeries[state.currentSemester][bName]) {
        return batchSeries[state.currentSemester][bName];
      }
      return /^[FEH]/.test(bName) ? "128" : "62";
    };
    
    const currentSeries = getSeries(state.currentBatch);
    
    for (const [batchName, batchSchedule] of Object.entries(semData)) {
      if (batchName === state.currentBatch) continue; // Skip current
      if (getSeries(batchName) !== currentSeries) continue; // Skip batches from a different series
      
      const hasMatch = batchSchedule.some(cls => 
        cls.day === targetClass.day &&
        cls.start === targetClass.start &&
        cls.duration === targetClass.duration &&
        cls.code === targetClass.code &&
        cls.teacher === targetClass.teacher &&
        cls.title === targetClass.title
      );
      
      if (hasMatch) {
        shared.push(batchName);
      }
    }
    return shared;
  }
  
  function getActiveSeries() {
    if (state.searchSeries === '62' || state.searchSeries === '128') return state.searchSeries;
    if (typeof document !== 'undefined' && document.body && document.body.classList && document.body.classList.contains('series-128')) {
      return '128';
    }
    const sem = String(state.currentSemester || '');
    if (typeof batchSeries !== 'undefined' && batchSeries[sem] && batchSeries[sem][state.currentBatch]) {
      return batchSeries[sem][state.currentBatch];
    }
    return '62';
  }

  function getBatchSeriesFor(sem, batch) {
    const s = String(sem || state.currentSemester || '');
    if (typeof batchSeries !== 'undefined' && batchSeries[s] && batchSeries[s][batch]) {
      return batchSeries[s][batch];
    }
    return /^[FEH]/.test(batch || '') ? '128' : '62';
  }

  // ==================== ROOM SCHEDULE GENERATION ====================
  function loadRoomSchedule(roomCode, roomName, targetSeries) {
    const activeSeries = targetSeries || getActiveSeries();
    if (!state.searchReturnBatch) state.searchReturnBatch = state.currentBatch;
    state.searchSeries = activeSeries;

    if (dom.selectedBatchLabel) dom.selectedBatchLabel.textContent = `Room: ${roomCode}`;
    if (dom.floatingBatch) dom.floatingBatch.textContent = `ROOM ${roomCode}`;

    state.currentBatch = roomCode;
    state.isTeacherMode = false;
    state.isRoomMode = true;

    document.querySelectorAll('.batch-btn').forEach(btn => btn.classList.remove('active-batch'));

    let roomSchedule = [];
    const matchesRoom = (codeStr) => (codeStr || '').split(',').map(r => r.trim()).includes(roomCode);

    // Search strictly within the active series (62 OR 128) across the active semester first (or all sems in that series)
    if (typeof scheduleMap !== 'undefined') {
      Object.keys(scheduleMap).forEach(semKey => {
        const semBatches = scheduleMap[semKey];
        Object.keys(semBatches).forEach(batchKey => {
          if (getBatchSeriesFor(semKey, batchKey) !== activeSeries) return;
          const classes = semBatches[batchKey];
          classes.forEach(cls => {
            if (matchesRoom(cls.code)) {
              let existing = roomSchedule.find(c =>
                c.day === cls.day &&
                c.start === cls.start &&
                c.duration === cls.duration &&
                c.title === cls.title &&
                c.teacher === cls.teacher &&
                c.type === cls.type
              );

              if (existing) {
                if (!existing.batchNames.includes(batchKey)) {
                  existing.batchNames.push(batchKey);
                }
              } else {
                roomSchedule.push({
                  ...cls,
                  _sem: semKey,
                  batchNames: [batchKey]
                });
              }
            }
          });
        });
      });
    }

    // Also include elective classes held in this room for the active series ONLY
    if (typeof electivesConfig !== 'undefined' && electivesConfig) {
      Object.entries(electivesConfig).forEach(([semKey, cfg]) => {
        Object.values(cfg.options || {}).forEach(opts => {
          opts.forEach(opt => {
            (opt.slots || []).forEach(slot => {
              const sBatches = (slot.batches || []).filter(b => getBatchSeriesFor(semKey, b) === activeSeries);
              if (sBatches.length === 0) return;
              if (matchesRoom(slot.code)) {
                let existing = roomSchedule.find(c =>
                  c.day === slot.day &&
                  c.start === slot.start &&
                  c.duration === slot.duration &&
                  c.title === slot.title &&
                  c.teacher === slot.teacher &&
                  c.type === slot.type
                );
                if (existing) {
                  sBatches.forEach(b => {
                    if (!existing.batchNames.includes(b)) existing.batchNames.push(b);
                  });
                } else {
                  roomSchedule.push({
                    day: slot.day,
                    start: slot.start,
                    duration: slot.duration,
                    title: slot.title,
                    code: slot.code,
                    teacher: slot.teacher,
                    type: slot.type,
                    _sem: semKey,
                    batchNames: [...sBatches]
                  });
                }
              }
            });
          });
        });
      });
    }

    state.currentSchedule = roomSchedule;
    renderInitialViews();
    
    // Manage UI elements for Teacher/Room mode
    const studentControls = document.getElementById('student-controls');
    const teacherControls = document.getElementById('teacher-controls');
    if (studentControls) studentControls.classList.add('hidden');
    if (teacherControls) teacherControls.classList.remove('hidden');

    const viewModeButtons = document.querySelector('.filter-group:nth-child(2) .filter-options');
    const jumpToDayButtons = document.querySelector('.filter-group:nth-child(3) .filter-options');
    if (viewModeButtons) { viewModeButtons.style.visibility = 'visible'; viewModeButtons.style.opacity = '1'; }
    if (jumpToDayButtons) { jumpToDayButtons.style.visibility = 'visible'; jumpToDayButtons.style.opacity = '1'; }
    
    // Keep Teacher Mode active in terms of UI layout (glass wall)
    state.isTeacherMode = true; // Temporary hack to reuse teacher UI 
    manageBackdrop(true);

    setTimeout(() => {
      highlightActiveClass();
      jumpToDay(state.currentDayIndex);
    }, 50);
  }

  function init() {
      overlay = document.getElementById('batch-scroller');
      badge = document.getElementById('floating-batch');
      if (!overlay || !badge) return;

      badge.addEventListener('touchstart', handleStart, { passive: false });
      badge.addEventListener('touchmove', handleMove, { passive: false });
      badge.addEventListener('touchend', handleEnd);
      badge.addEventListener('touchcancel', handleEnd);

      document.addEventListener('click', (e) => {
        if (isOpen && !isSwiping && !overlay.contains(e.target) && !badge.contains(e.target)) {
          close();
        }
      });

      overlay.addEventListener('click', (e) => {
        const item = e.target.closest('.scroll-item');
        if (item) {
          selectBatch(item.textContent);
          close();
        }
      });
    }

    function updateMasterList() {
      if (typeof scheduleMap === 'undefined') return;

      const semData = scheduleMap[state.currentSemester] || {};
      masterList = Object.keys(semData).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      );
    }

    function handleStart(e) {
      if (state.currentView !== 'swipe') return;

      updateMasterList();

      startY = e.touches[0].clientY;
      lastSwitchY = startY;
      isSwiping = false;

      if (!isOpen) open();
    }

    function handleMove(e) {
      if (state.currentView !== 'swipe') return;
      e.preventDefault();

      const currentY = e.touches[0].clientY;
      const deltaTotal = currentY - startY;
      const deltaStep = currentY - lastSwitchY;

      if (Math.abs(deltaTotal) > 10) {
        isSwiping = true;
      }

      const SENSITIVITY = 25;

      if (Math.abs(deltaStep) > SENSITIVITY) {
        const direction = deltaStep > 0 ? -1 : 1;

        shiftBatch(direction);
        lastSwitchY = currentY;
      }
    }

    function handleEnd(e) {
      if (isSwiping) {
        close();
      } else {
        if (!isOpen) open();
      }
      isSwiping = false;
    }

    function shiftBatch(direction) {
      const currentIndex = masterList.indexOf(state.currentBatch);
      if (currentIndex === -1) return;

      let newIndex = currentIndex + direction;

      if (newIndex >= masterList.length) newIndex = 0;
      if (newIndex < 0) newIndex = masterList.length - 1;

      const newBatch = masterList[newIndex];
      selectBatch(newBatch);
      renderList();
      if (navigator.vibrate) navigator.vibrate(5);
    }

    function open() {
      isOpen = true;
      renderList();
      overlay.classList.add('active');
      badge.classList.add('hide-self');
    }

    function close() {
      isOpen = false;
      overlay.classList.remove('active');
      badge.classList.remove('hide-self');
    }

    function renderList() {
      const currIdx = masterList.indexOf(state.currentBatch);
      if (currIdx === -1) return;

      const indices = [currIdx - 2, currIdx - 1, currIdx, currIdx + 1, currIdx + 2];

      overlay.innerHTML = '';

      indices.forEach(idx => {
        let actualIdx = idx;
        if (idx < 0) actualIdx = masterList.length + idx;
        if (idx >= masterList.length) actualIdx = idx - masterList.length;

        const batch = masterList[actualIdx];
        const div = document.createElement('div');
        const isCenter = (idx === currIdx);

        div.className = `scroll-item ${isCenter ? 'current' : ''}`;
        div.textContent = batch;
        overlay.appendChild(div);
      });
    }

    return { init };
  })();
  let state = {
    currentSemester: Storage.get('selectedSemester', '3'),
    currentSchedule: [],
    currentDayIndex: 0,
    currentBatch: 'A1',
    currentView: 'swipe',
    isDragging: false,
    startX: 0,
    startY: 0,
    currentTranslate: 0,
    prevTranslate: 0,
    totalDays: 6,
    dayNames: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    activeHighlightInterval: null,
    isVerticalScroll: false,
    isVerticalScrollPossible: false,
    initialScrollTop: 0,
    isTeacherMode: false,
    isRoomMode: false,
    wheelCooldown: false,
    isCustomMode: false,
    editingCardIndex: -1,
    shiftMode: null,
    reminderDismissedFor: null
  };

  const SHIFT_BIG_ROOMS = [
    'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9',
    'LT1', 'LT2', 'LT3',
    'FF1', 'FF2', 'FF3', 'FF4', 'FF5', 'FF6', 'FF7', 'FF8', 'FF9',
    'CR301', 'CR325', 'CR401', 'CR425', 'CR501', 'CR526'
  ];

  // Light, readable shortening for Table View ONLY (no cryptic acronyms like DAA/DSCO)
  const TABLE_SHORT_OVERRIDES = {
    'Artificial Intelligence and Machine Learning': 'AI & ML',
    'Environmental Studies': 'EVS',
    'Design and Analysis of Algorithms': 'Design & Algo',
    'Digital Systems and Computer Organization': 'Digital Systems…',
    'Digital Systems & Organization': 'Digital Systems…',
    'Python for Machine Learning and Predictive Analytics': 'Python for ML…',
    'Introduction to Artificial Intelligence with Python': 'AI with Python',
    'AI, Marketing and Consumer Behaviour': 'AI, Marketing…',
    'Humans, AI and the Future of Work': 'Humans & AI…'
  };

  function truncateWords(text, maxWords) {
    const clean = (text || '').trim();
    const words = clean.split(/\s+/);
    if (words.length <= maxWords) return clean;
    const trimmed = words.slice(0, maxWords).join(' ').replace(/[\s,&]+(and|of|for|to|in|the)$/i, '').replace(/[,;:\-]+$/, '');
    return trimmed + '…';
  }

  function getTableShortTitle(fullTitle) {
    const base = (fullTitle || '').includes('(') ? fullTitle.split('(')[0].trim() : (fullTitle || '').trim();
    if (TABLE_SHORT_OVERRIDES[base]) return TABLE_SHORT_OVERRIDES[base];

    // Apply only well-known natural replacements
    const readable = base
      .replace(/\bArtificial Intelligence\b/gi, 'AI')
      .replace(/\bMachine Learning\b/gi, 'ML')
      .replace(/\bEnvironmental Studies\b/gi, 'EVS')
      .replace(/\bAlgorithms\b/gi, 'Algo');

    return truncateWords(readable, 3);
  }

  // Dynamically abbreviate rows from Saturday -> Monday ONLY when the table exceeds viewport height
  function fitTableToViewport() {
    const container = document.getElementById('compact-container');
    const table = document.querySelector('.weekly-table');
    if (!container || !table || container.classList.contains('hidden-view')) return;
    if (state.shiftMode) return;

    const subjectSpans = table.querySelectorAll('.cell-subject');
    if (!subjectSpans || subjectSpans.length === 0) return;

    // Reset to full titles first so we only shorten when actually overflowing
    subjectSpans.forEach(sp => {
      if (sp.dataset.fullTitle) sp.textContent = sp.dataset.fullTitle;
    });

    const footerReserve = 48; // Space for bottom footer tab
    const availableH = container.clientHeight - footerReserve;
    if (availableH <= 0 || table.scrollHeight <= availableH) return;

    // Progressively shorten starting from Saturday (day 6) up to Monday (day 1)
    for (let day = 6; day >= 1; day--) {
      if (table.scrollHeight <= availableH) break;
      const row = table.querySelector(`tbody tr[data-day="${day}"]`);
      if (!row) continue;
      row.querySelectorAll('.cell-subject').forEach(sp => {
        if (sp.dataset.shortTitle) sp.textContent = sp.dataset.shortTitle;
      });
    }
  }

  // ==================== ELECTIVES & SEMESTER HELPERS ====================
  function getAvailableSemesters() {
    if (typeof scheduleMap === 'undefined' || !scheduleMap) return [];
    return Object.keys(scheduleMap).sort((a, b) => Number(a) - Number(b));
  }

  function getAvailableSeries(sem) {
    if (typeof batchSeries === 'undefined' || !batchSeries || !batchSeries[sem]) return ['62'];
    const unique = [...new Set(Object.values(batchSeries[sem]))].sort((a, b) => Number(a) - Number(b));
    return unique.length > 0 ? unique : ['62'];
  }

  function getSelectedElectives(sem, batch) {
    const targetBatch = batch || state.currentBatch;
    if (!targetBatch) return {};
    const perBatchKey = `selectedElectives_${sem}_${targetBatch}`;
    return Storage.getJSON(perBatchKey, {}) || {};
  }

  function saveSelectedElectives(sem, batch, selections) {
    const targetBatch = batch || state.currentBatch;
    if (!targetBatch) return;
    Storage.setJSON(`selectedElectives_${sem}_${targetBatch}`, selections || {});
  }

  function getBatchElectiveCategories(sem, batch) {
    if (typeof electivesConfig === 'undefined' || !electivesConfig || !electivesConfig[sem]) return [];
    const cfg = electivesConfig[sem];
    return (cfg.categories || []).filter(cat => {
      const opts = (cfg.options && cfg.options[cat.id]) || [];
      return opts.some(opt => (opt.batches || []).includes(batch));
    });
  }

  function getElectiveSlotsForBatch(sem, batch, selections) {
    if (typeof electivesConfig === 'undefined' || !electivesConfig || !electivesConfig[sem]) return [];
    const cfg = electivesConfig[sem];
    const picked = selections || getSelectedElectives(sem, batch);
    const extra = [];

    (cfg.categories || []).forEach(cat => {
      const chosenCode = picked[cat.id];
      if (!chosenCode) return;
      const opt = ((cfg.options && cfg.options[cat.id]) || []).find(o => o.code === chosenCode);
      if (!opt) return;
      (opt.slots || []).forEach(slot => {
        if ((slot.batches || []).includes(batch)) {
          extra.push({
            day: slot.day,
            start: slot.start,
            duration: slot.duration,
            title: slot.title,
            code: slot.code,
            teacher: slot.teacher,
            type: slot.type,
            electiveCategory: cat.id,
            electiveCode: opt.code,
            sharedBatches: (slot.batches || []).filter(b => b !== batch)
          });
        }
      });
    });

    return extra;
  }

  function getOfficialSchedule(sem, batch) {
    let base = [];
    if (typeof scheduleMap !== 'undefined' && scheduleMap && scheduleMap[sem] && scheduleMap[sem][batch]) {
      base = JSON.parse(JSON.stringify(scheduleMap[sem][batch]));
    }
    const elecSlots = getElectiveSlotsForBatch(sem, batch);
    return base.concat(elecSlots);
  }

  function updateElectivesTriggerUI() {
    const group = document.getElementById('electives-filter-group');
    const textEl = document.getElementById('electives-trigger-text');
    const cats = getBatchElectiveCategories(state.currentSemester, state.currentBatch);

    if (group && textEl) {
      if (cats.length === 0) {
        group.classList.add('hidden');
      } else {
        group.classList.remove('hidden');
        const picked = getSelectedElectives(state.currentSemester, state.currentBatch);
        const requiredCats = cats.filter(cat => !cat.optional);
        const optionalCats = cats.filter(cat => cat.optional);
        const reqCount = requiredCats.filter(cat => picked[cat.id]).length;
        const hasOptional = optionalCats.some(cat => picked[cat.id]);
        if (requiredCats.length > 0) {
          if (reqCount === 0 && !hasOptional) {
            textEl.textContent = 'Pick Your Electives';
          } else {
            textEl.textContent = `${reqCount}/${requiredCats.length} Electives${hasOptional ? ' + Minor' : ' Selected'}`;
          }
        } else {
          textEl.textContent = hasOptional ? 'Minor Selected' : 'Pick Minor (Optional)';
        }
      }
    }
    updateElectiveReminderPill();
  }

  let reminderHideTimer = null;

  function updateElectiveReminderPill() {
    const pill = document.getElementById('elective-reminder-pill');
    const textEl = document.getElementById('elective-reminder-text');
    if (!pill || !textEl) return;

    if (reminderHideTimer) {
      clearTimeout(reminderHideTimer);
      reminderHideTimer = null;
    }

    const batchKey = `${state.currentSemester}_${state.currentBatch}`;
    const modal = document.getElementById('elective-modal');
    const modalOpen = modal && !modal.classList.contains('hidden-modal');
    const cats = getBatchElectiveCategories(state.currentSemester, state.currentBatch);
    const requiredCats = cats.filter(cat => !cat.optional);

    if (
      requiredCats.length === 0 ||
      state.isTeacherMode ||
      state.isRoomMode ||
      state.shiftMode ||
      modalOpen ||
      state.reminderDismissedFor === batchKey
    ) {
      pill.classList.add('hidden');
      return;
    }

    const picked = getSelectedElectives(state.currentSemester, state.currentBatch);
    const count = requiredCats.filter(cat => picked[cat.id]).length;
    if (count >= requiredCats.length) {
      pill.classList.add('hidden');
      return;
    }

    textEl.textContent = `${count}/${requiredCats.length} electives chosen (${state.currentBatch}) • Tap to pick`;
    pill.classList.remove('hidden');

    // Auto-hide after 12 seconds so it never sits on top of the timetable
    reminderHideTimer = setTimeout(() => {
      pill.classList.add('hidden');
      state.reminderDismissedFor = batchKey;
      reminderHideTimer = null;
    }, 12000);
  }

  // ==================== CUSTOM SCHEDULE MODULE ====================
  // Smart sync: unedited classes always come from official.
  // Only user-edited/added classes are stored separately.
  const CustomSchedule = {
    // Old key (for backward compat / migration)
    _oldKey: (sem, batch) => `customSchedule_${sem}_${batch}`,
    // New key: stores ONLY user edits/additions/deletions
    _editsKey: (sem, batch) => `customEdits_${sem}_${batch}`,

    // --- Generate a stable key to identify an official class ---
    _classKey: (cls) => `${cls.day}_${cls.start}_${cls.duration}_${cls.title}_${cls.type}`,

    // --- Load/Save user edits ---
    loadEdits: (sem, batch) => {
      return Storage.getJSON(CustomSchedule._editsKey(sem, batch), null);
    },
    saveEdits: (sem, batch, edits) => {
      Storage.setJSON(CustomSchedule._editsKey(sem, batch), edits);
    },

    // --- Migrate old format to new format (one-time) ---
    _migrate: (sem, batch) => {
      const oldData = Storage.getJSON(CustomSchedule._oldKey(sem, batch), null);
      if (!oldData) return null; // Nothing to migrate

      // Get current official schedule
      const official = getOfficialSchedule(sem, batch);

      const edits = [];
      // Compare each old entry to official
      oldData.forEach(oldEntry => {
        // Try to find a matching official class
        const officialMatch = official.find(o =>
          o.day === oldEntry.day &&
          o.start === oldEntry.start &&
          o.duration === oldEntry.duration &&
          o.title === oldEntry.title &&
          o.type === oldEntry.type &&
          o.code === oldEntry.code &&
          o.teacher === oldEntry.teacher
        );
        if (!officialMatch) {
          // This entry was either edited or added by user
          // Try to find original by position (day+start+type)
          const possibleOriginal = official.find(o =>
            o.day === oldEntry.day &&
            o.start === oldEntry.start &&
            o.duration === oldEntry.duration &&
            o.type === oldEntry.type
          );
          if (possibleOriginal) {
            // It's an edit of an official class
            edits.push({
              ...oldEntry,
              _originalKey: CustomSchedule._classKey(possibleOriginal),
              _isEdited: true
            });
          } else {
            // It's a brand new class added by user
            edits.push({
              ...oldEntry,
              _isNew: true
            });
          }
        }
        // If it matches official exactly, skip it (no need to store)
      });

      // Save new format and remove old key
      CustomSchedule.saveEdits(sem, batch, edits);
      localStorage.removeItem(CustomSchedule._oldKey(sem, batch));
      return edits;
    },

    // --- Build the merged schedule: official + user edits ---
    buildMerged: (sem, batch) => {
      // Check for old format migration first
      let edits = CustomSchedule.loadEdits(sem, batch);
      if (edits === null) {
        // Try migrating from old format
        edits = CustomSchedule._migrate(sem, batch);
      }
      if (!edits) edits = [];

      // Start with a deep clone of official (core + selected electives)
      const official = getOfficialSchedule(sem, batch);

      // Build a set of deleted original keys
      const deletedKeys = new Set();
      edits.forEach(e => {
        if (e._deleted && e._originalKey) deletedKeys.add(e._originalKey);
      });

      // Start with official entries (excluding deleted ones)
      const merged = [];
      official.forEach(cls => {
        const key = CustomSchedule._classKey(cls);
        if (deletedKeys.has(key)) return; // User deleted this

        // Check if user edited this class
        const edit = edits.find(e => e._isEdited && e._originalKey === key);
        if (edit) {
          // Use user's edited version (without internal flags)
          const { _originalKey, _isEdited, ...cleanEdit } = edit;
          merged.push(cleanEdit);
        } else {
          merged.push(cls); // Unedited, use latest official
        }
      });

      // Add user-added classes
      edits.forEach(e => {
        if (e._isNew) {
          const { _isNew, ...cleanEntry } = e;
          merged.push(cleanEntry);
        }
      });

      return merged;
    },

    // --- Check if this batch has ANY user edits ---
    hasEdits: (sem, batch) => {
      const edits = CustomSchedule.loadEdits(sem, batch);
      return edits !== null && edits.length > 0;
    },

    // --- Add a new class (user-created) ---
    addEntry: (sem, batch, entry) => {
      let edits = CustomSchedule.loadEdits(sem, batch) || [];
      edits.push({ ...entry, _isNew: true });
      CustomSchedule.saveEdits(sem, batch, edits);
      return CustomSchedule.buildMerged(sem, batch);
    },

    // --- Update an existing class ---
    // mergedIndex is the index in the MERGED schedule (state.currentSchedule)
    updateEntry: (sem, batch, mergedIndex, updatedEntry) => {
      const currentSchedule = state.currentSchedule;
      if (mergedIndex < 0 || mergedIndex >= currentSchedule.length) return currentSchedule;

      const originalCls = currentSchedule[mergedIndex];
      let edits = CustomSchedule.loadEdits(sem, batch) || [];

      // Get official schedule (core + selected electives) to check if this was an official class
      const official = getOfficialSchedule(sem, batch);

      // Find if this class matches an official entry
      const officialMatch = official.find(o => CustomSchedule._classKey(o) === CustomSchedule._classKey(originalCls));

      // Check if this was already a user edit
      const existingEditIdx = edits.findIndex(e => {
        if (e._isEdited && e._originalKey) {
          return e._originalKey === CustomSchedule._classKey(originalCls);
        }
        if (e._isNew) {
          // Match new entries by all fields
          return e.day === originalCls.day && e.start === originalCls.start &&
                 e.title === originalCls.title && e.type === originalCls.type;
        }
        return false;
      });

      if (existingEditIdx >= 0) {
        // Update existing edit
        const oldEdit = edits[existingEditIdx];
        edits[existingEditIdx] = { ...oldEdit, ...updatedEntry };
      } else if (officialMatch) {
        // First time editing an official class
        edits.push({
          ...originalCls,
          ...updatedEntry,
          _originalKey: CustomSchedule._classKey(officialMatch),
          _isEdited: true
        });
      } else {
        // Editing a new class that was added
        edits.push({ ...originalCls, ...updatedEntry, _isNew: true });
      }

      CustomSchedule.saveEdits(sem, batch, edits);
      return CustomSchedule.buildMerged(sem, batch);
    },

    // --- Delete a class ---
    deleteEntry: (sem, batch, mergedIndex) => {
      const currentSchedule = state.currentSchedule;
      if (mergedIndex < 0 || mergedIndex >= currentSchedule.length) return currentSchedule;

      const cls = currentSchedule[mergedIndex];
      let edits = CustomSchedule.loadEdits(sem, batch) || [];

      // Get official schedule (core + selected electives)
      const official = getOfficialSchedule(sem, batch);

      const officialMatch = official.find(o => CustomSchedule._classKey(o) === CustomSchedule._classKey(cls));

      // Remove any existing edit for this class
      edits = edits.filter(e => {
        if (e._isEdited && e._originalKey === CustomSchedule._classKey(cls)) return false;
        if (e._isNew && e.day === cls.day && e.start === cls.start &&
            e.title === cls.title && e.type === cls.type) return false;
        return true;
      });

      if (officialMatch) {
        // Mark official class as deleted
        edits.push({
          _originalKey: CustomSchedule._classKey(officialMatch),
          _deleted: true
        });
      }
      // If it was a user-added class, just removing the edit entry is enough

      CustomSchedule.saveEdits(sem, batch, edits);
      return CustomSchedule.buildMerged(sem, batch);
    },

    // Keep old methods for compatibility but they now delegate
    ensureClone: (sem, batch) => CustomSchedule.buildMerged(sem, batch)
  };

  const dom = {
    daysTrack: null,
    timetableContainer: null,
    compactContainer: null,
    tableBody: null,
    batchGrid: null,
    floatingBatch: null,
    filterArrow: null,
    filterPanel: null,
    dropdownContent: null
  };


  // ==================== SHARED BATCHES HELPER ====================
  // Compress consecutive batch numbers (>=3) into en-dash ranges, e.g. "A1–A5, A7, A8, A10, A15–A18"
  function formatBatchRanges(batches) {
    if (!Array.isArray(batches) || batches.length === 0) return '';
    const unique = [...new Set(batches.map(b => String(b).trim()).filter(Boolean))];
    const parsed = [];
    const other = [];

    unique.forEach(b => {
      const m = b.match(/^([A-Za-z]+)(\d+)$/);
      if (m) {
        parsed.push({ raw: b, prefix: m[1].toUpperCase(), num: parseInt(m[2], 10) });
      } else {
        other.push(b);
      }
    });

    parsed.sort((a, b) => a.prefix.localeCompare(b.prefix) || a.num - b.num);

    const out = [];
    let i = 0;
    while (i < parsed.length) {
      const start = parsed[i];
      let end = start;
      let j = i + 1;
      while (j < parsed.length && parsed[j].prefix === start.prefix && parsed[j].num === end.num + 1) {
        end = parsed[j];
        j++;
      }
      const runLen = j - i;
      if (runLen >= 3) {
        out.push(`${start.prefix}${start.num}–${end.prefix}${end.num}`);
      } else if (runLen === 2) {
        out.push(`${start.raw}, ${end.raw}`);
      } else {
        out.push(start.raw);
      }
      i = j;
    }

    return out.concat(other).join(', ');
  }

  function findSharedBatches(targetClass, ignoreCustomMode = false) {
    if (state.isTeacherMode || state.isRoomMode || (!ignoreCustomMode && state.isCustomMode)) return [];
    if (targetClass.electiveCategory && Array.isArray(targetClass.sharedBatches)) {
      return targetClass.sharedBatches;
    }
    if (!scheduleMap || !scheduleMap[state.currentSemester]) return [];
    
    const semData = scheduleMap[state.currentSemester];
    const shared = [];
    
    for (const [batchName, batchSchedule] of Object.entries(semData)) {
      if (batchName === state.currentBatch) continue; // Skip current
      
      const hasMatch = batchSchedule.some(cls => 
        cls.day === targetClass.day &&
        cls.start === targetClass.start &&
        cls.duration === targetClass.duration &&
        cls.code === targetClass.code &&
        cls.teacher === targetClass.teacher &&
        cls.title === targetClass.title
      );
      
      if (hasMatch) {
        shared.push(batchName);
      }
    }
    return shared;
  }
  
  function getActiveSeries() {
    if (state.searchSeries === '62' || state.searchSeries === '128') return state.searchSeries;
    if (typeof document !== 'undefined' && document.body && document.body.classList && document.body.classList.contains('series-128')) {
      return '128';
    }
    const sem = String(state.currentSemester || '');
    if (typeof batchSeries !== 'undefined' && batchSeries[sem] && batchSeries[sem][state.currentBatch]) {
      return batchSeries[sem][state.currentBatch];
    }
    return '62';
  }

  function getBatchSeriesFor(sem, batch) {
    const s = String(sem || state.currentSemester || '');
    if (typeof batchSeries !== 'undefined' && batchSeries[s] && batchSeries[s][batch]) {
      return batchSeries[s][batch];
    }
    return /^[FEH]/.test(batch || '') ? '128' : '62';
  }

  // ==================== ROOM SCHEDULE GENERATION ====================
  function loadRoomSchedule(roomCode, roomName, targetSeries) {
    const activeSeries = targetSeries || getActiveSeries();
    if (!state.searchReturnBatch) state.searchReturnBatch = state.currentBatch;
    state.searchSeries = activeSeries;

    if (dom.selectedBatchLabel) dom.selectedBatchLabel.textContent = `Room: ${roomCode}`;
    if (dom.floatingBatch) dom.floatingBatch.textContent = `ROOM ${roomCode}`;

    state.currentBatch = roomCode;
    state.isTeacherMode = false;
    state.isRoomMode = true;

    document.querySelectorAll('.batch-btn').forEach(btn => btn.classList.remove('active-batch'));

    let roomSchedule = [];
    const matchesRoom = (codeStr) => (codeStr || '').split(',').map(r => r.trim()).includes(roomCode);

    // Search strictly within the active series (62 OR 128) across the active semester first (or all sems in that series)
    if (typeof scheduleMap !== 'undefined') {
      Object.keys(scheduleMap).forEach(semKey => {
        const semBatches = scheduleMap[semKey];
        Object.keys(semBatches).forEach(batchKey => {
          if (getBatchSeriesFor(semKey, batchKey) !== activeSeries) return;
          const classes = semBatches[batchKey];
          classes.forEach(cls => {
            if (matchesRoom(cls.code)) {
              let existing = roomSchedule.find(c =>
                c.day === cls.day &&
                c.start === cls.start &&
                c.duration === cls.duration &&
                c.title === cls.title &&
                c.teacher === cls.teacher &&
                c.type === cls.type
              );

              if (existing) {
                if (!existing.batchNames.includes(batchKey)) {
                  existing.batchNames.push(batchKey);
                }
              } else {
                roomSchedule.push({
                  ...cls,
                  _sem: semKey,
                  batchNames: [batchKey]
                });
              }
            }
          });
        });
      });
    }

    // Also include elective classes held in this room for the active series ONLY
    if (typeof electivesConfig !== 'undefined' && electivesConfig) {
      Object.entries(electivesConfig).forEach(([semKey, cfg]) => {
        Object.values(cfg.options || {}).forEach(opts => {
          opts.forEach(opt => {
            (opt.slots || []).forEach(slot => {
              const sBatches = (slot.batches || []).filter(b => getBatchSeriesFor(semKey, b) === activeSeries);
              if (sBatches.length === 0) return;
              if (matchesRoom(slot.code)) {
                let existing = roomSchedule.find(c =>
                  c.day === slot.day &&
                  c.start === slot.start &&
                  c.duration === slot.duration &&
                  c.title === slot.title &&
                  c.teacher === slot.teacher &&
                  c.type === slot.type
                );
                if (existing) {
                  sBatches.forEach(b => {
                    if (!existing.batchNames.includes(b)) existing.batchNames.push(b);
                  });
                } else {
                  roomSchedule.push({
                    day: slot.day,
                    start: slot.start,
                    duration: slot.duration,
                    title: slot.title,
                    code: slot.code,
                    teacher: slot.teacher,
                    type: slot.type,
                    _sem: semKey,
                    batchNames: [...sBatches]
                  });
                }
              }
            });
          });
        });
      });
    }

    state.currentSchedule = roomSchedule;
    renderInitialViews();
    
    // Manage UI elements for Teacher/Room mode
    const studentControls = document.getElementById('student-controls');
    const teacherControls = document.getElementById('teacher-controls');
    if (studentControls) studentControls.classList.add('hidden');
    if (teacherControls) teacherControls.classList.remove('hidden');

    const viewModeButtons = document.querySelector('.filter-group:nth-child(2) .filter-options');
    const jumpToDayButtons = document.querySelector('.filter-group:nth-child(3) .filter-options');
    if (viewModeButtons) { viewModeButtons.style.visibility = 'visible'; viewModeButtons.style.opacity = '1'; }
    if (jumpToDayButtons) { jumpToDayButtons.style.visibility = 'visible'; jumpToDayButtons.style.opacity = '1'; }
    
    // Keep Teacher Mode active in terms of UI layout (glass wall)
    state.isTeacherMode = true; // Temporary hack to reuse teacher UI 
    manageBackdrop(true);

    setTimeout(() => {
      highlightActiveClass();
      jumpToDay(state.currentDayIndex);
    }, 50);
  }

  function init() {
    console.log('Initializing Timetable App...');
    cacheDOMElements();
    loadSavedPreferences();
    setupEventListeners();
    initializeBatchDropdown();
    BatchScroller.init();

    // Initialize Custom Mode Autocomplete
    if (typeof setupAutocomplete === 'function') {
      setupAutocomplete();
    }

    const teacherBtn = document.getElementById('teacher-mode-btn');
    if (teacherBtn) teacherBtn.addEventListener('click', toggleTeacherMode);

    // Custom Mode Toggle
    const modeToggleSwipe = document.getElementById('mode-toggle-swipe');
    if (modeToggleSwipe) modeToggleSwipe.addEventListener('click', (e) => { e.stopPropagation(); toggleCustomMode(); });

    // Restore custom mode state
    state.isCustomMode = Storage.get('isCustomMode', 'false') === 'true';
    if (state.isCustomMode) {
      document.body.classList.add('custom-mode');
      const btn = document.getElementById('mode-toggle-swipe');
      if (btn) { btn.classList.add('custom-active'); btn.textContent = '✏️'; }
      const fab = document.getElementById('floating-add-btn');
      if (fab) fab.style.display = 'flex';
      // Load custom schedule
      state.currentSchedule = CustomSchedule.ensureClone(state.currentSemester, state.currentBatch);
      showEditShiftHint();
    }

    // Wire up floating add button
    const fab = document.getElementById('floating-add-btn');
    if (fab) fab.onclick = () => openAddClassForm(state.currentDayIndex + 1);

    initAddClassForm();
    initTeacherSearch();
    initElectiveModal();
    renderInitialViews();
    startActiveHighlighting();

    // Auto-prompt first-time visitors (including returning PWA users upgrading to a new sem with electives)
    maybePromptElectives(state.currentSemester, state.currentBatch);

    // FIX LAYOUT
    setTimeout(() => {
      handleResize();
      jumpToDay(state.currentDayIndex);
    }, 100);

    // 1. Run immediately (50ms) so it feels instant
    setTimeout(() => {
      handleResize(); // This now uses instant jump internally
      jumpToDay(state.currentDayIndex, false); // Force Instant Jump
      highlightActiveClass();
    }, 50);

    // 2. Safety Check (In case browser was slow to calculate width)
    setTimeout(() => {
      const trackWidth = dom.timetableContainer ? dom.timetableContainer.offsetWidth : window.innerWidth;
      // If the math is wrong (we aren't exactly on the day), snap it again instantly
      if (Math.abs(state.currentTranslate) % trackWidth !== 0 || trackWidth === 0) {
        handleResize();
        jumpToDay(state.currentDayIndex, false); // Instant Correction
      }
    }, 300);
  }

  function cacheDOMElements() {
    dom.daysTrack = document.getElementById('daysTrack');
    dom.timetableContainer = document.getElementById('timetable-container');
    dom.compactContainer = document.getElementById('compact-container');
    dom.tableBody = document.querySelector('.weekly-table tbody');
    dom.batchGrid = document.getElementById('batchGrid');
    dom.floatingBatch = document.getElementById('floating-batch');
    dom.filterArrow = document.getElementById('filter-arrow');
    dom.filterPanel = document.getElementById('filter-panel');
    dom.dropdownContent = document.getElementById('batch-dropdown-content');
  }

  function loadSavedPreferences() {
    const availableSems = getAvailableSemesters();
    if (availableSems.length > 0 && !availableSems.includes(String(state.currentSemester))) {
      state.currentSemester = availableSems[0];
      Storage.set('selectedSemester', state.currentSemester);
    }

    let savedBatch = Storage.get('selectedBatch', 'A1');
    if (typeof scheduleMap !== 'undefined' && scheduleMap && scheduleMap[state.currentSemester]) {
      const semBatches = Object.keys(scheduleMap[state.currentSemester]).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      );
      if (!scheduleMap[state.currentSemester][savedBatch] && semBatches.length > 0) {
        savedBatch = semBatches[0];
      }
    }
    state.currentBatch = savedBatch;
    state.currentSchedule = getOfficialSchedule(state.currentSemester, state.currentBatch);

    state.currentView = Storage.get('preferredView', 'swipe');
    const savedTheme = Storage.get('theme', 'dark');
    document.body.setAttribute('data-theme', savedTheme);
    const themeBtn = document.getElementById('theme-btn');
    if (themeBtn) themeBtn.textContent = savedTheme === 'dark' ? '☀' : '🌙';

    const today = DateTime.getCurrentDay();
    state.currentDayIndex = (today >= 1 && today <= 6) ? today - 1 : 0;
  }

  function setupEventListeners() {
    if (dom.daysTrack) {
      dom.daysTrack.addEventListener('touchstart', handleTouchStart, { passive: false });
      dom.daysTrack.addEventListener('touchmove', handleTouchMove, { passive: false });
      dom.daysTrack.addEventListener('touchend', handleTouchEnd);
      dom.daysTrack.addEventListener('mousedown', handleMouseStart);
      dom.daysTrack.addEventListener('mousemove', handleMouseMove);
      dom.daysTrack.addEventListener('mouseup', handleMouseEnd);
      dom.daysTrack.addEventListener('mouseleave', handleMouseLeave);
    }
    if (dom.timetableContainer) {
      dom.timetableContainer.addEventListener('wheel', handleWheel, { passive: false });
    }
    window.addEventListener('resize', debounce(handleResize, 200));
    document.addEventListener('click', handleOutsideClick);
    document.addEventListener('keydown', handleKeyboardNavigation);
    // Listen for Semester Clicks
    document.querySelectorAll('.sem-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        selectSemester(e.target.getAttribute('data-sem'));
      });
    });
  }

  // ==================== RENDERING ====================
  function renderInitialViews() {
    updateBatchLabels(state.currentBatch);
    setViewMode(state.currentView, false); // <--- Add 'false' here to prevent closing
    renderMobileView();
    renderDesktopView();
  }

  function updateBatchLabels(batchName) {
    if (dom.floatingBatch) {
      if (state.isRoomMode) {
        dom.floatingBatch.textContent = `ROOM ${batchName}`;
      } else {
        dom.floatingBatch.textContent = `BATCH ${batchName}`;
      }
    }

    const cornerLabel = document.getElementById('table-corner-label');
    if (cornerLabel) {
      if (state.isTeacherMode || state.isRoomMode) {
        cornerLabel.innerHTML = 'Day';
      } else {
        const modeIcon = state.isCustomMode ? '✏️' : '📋';
        const modeClass = state.isCustomMode ? 'custom-active' : '';
        cornerLabel.innerHTML = `
                  <div style="display: inline-block; font-size: 0.9rem; color: var(--accent-color); font-weight: 800; border: 1px solid var(--accent-color); background: rgba(187, 134, 252, 0.1); border-radius: 6px; padding: 1px 8px; margin-bottom: 2px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); letter-spacing: 0.5px;">
                      ${batchName}
                  </div>
                  <button class="corner-mode-btn ${modeClass}" onclick="TimetableApp.toggleCustomMode(); event.stopPropagation();">${modeIcon}</button>
              `;
      }
    }
  }

  function renderMobileView() {
    if (!dom.daysTrack) return;
    dom.daysTrack.innerHTML = '';
    for (let day = 1; day <= 6; day++) {
      dom.daysTrack.appendChild(createDayView(day));
    }
  }

  let editShiftHintActive = false;
  let editShiftHintTimer = null;

  function showEditShiftHint() {
    editShiftHintActive = true;
    if (editShiftHintTimer) {
      clearTimeout(editShiftHintTimer);
      editShiftHintTimer = null;
    }
    editShiftHintTimer = setTimeout(() => {
      editShiftHintActive = false;
      editShiftHintTimer = null;
      document.querySelectorAll('.edit-shift-hint').forEach(el => {
        el.classList.add('hiding');
        setTimeout(() => el.remove(), 350);
      });
    }, 5000);
  }

  function isClassModifiedFromOfficial(cls, officialList) {
    if (!Array.isArray(officialList)) return false;
    return !officialList.some(o =>
      o.day === cls.day &&
      o.start === cls.start &&
      o.duration === cls.duration &&
      o.title === cls.title &&
      o.type === cls.type &&
      o.code === cls.code &&
      o.teacher === cls.teacher
    );
  }

  function createDayView(day) {
    const dayView = document.createElement('div');
    dayView.className = 'day-view';
    dayView.setAttribute('data-day-index', day);
    dayView.id = `day-${day}`;

    const header = document.createElement('h2');
    header.className = 'day-header';
    header.textContent = state.dayNames[day];
    dayView.appendChild(header);

    if (state.shiftMode) {
      renderShiftDayCards(dayView, day);
      return dayView;
    }

    const dayClasses = state.currentSchedule
      .filter(s => s.day === day)
      .sort((a, b) => a.start - b.start);

    if (state.isCustomMode && !state.isTeacherMode && !state.isRoomMode && editShiftHintActive && dayClasses.length > 0) {
      const hint = document.createElement('div');
      hint.className = 'edit-shift-hint';
      hint.innerHTML = '<span class="shift-btn-sparkle">✦</span> Hold any class card to <strong>SHIFT</strong>';
      dayView.appendChild(hint);
    }

    if (dayClasses.length === 0) {
      dayView.appendChild(createNoClassesCard());
    } else {
      renderDayClasses(dayView, dayClasses);
    }

    // Add "+" button in custom mode
    if (state.isCustomMode) {
      const addBtn = document.createElement('button');
      addBtn.className = 'add-class-btn';
      addBtn.innerHTML = '<span class="plus-icon">+</span> Add Class';
      addBtn.onclick = (e) => { e.stopPropagation(); openAddClassForm(day); };
      dayView.appendChild(addBtn);
    }

    return dayView;
  }

  function getLunchHour(sem, batch) {
    const targetSem = String(sem || state.currentSemester);
    const targetBatch = batch || state.currentBatch;
    const series = (typeof batchSeries !== 'undefined' && batchSeries[targetSem] && batchSeries[targetSem][targetBatch])
      ? batchSeries[targetSem][targetBatch]
      : (typeof document !== 'undefined' && document.body && document.body.classList && document.body.classList.contains('series-128') ? '128' : '62');
    if (typeof lunchHours !== 'undefined' && lunchHours && lunchHours[targetSem] && typeof lunchHours[targetSem][series] === 'number') {
      return lunchHours[targetSem][series];
    }
    return targetSem === '1' ? 12 : 13;
  }

  function renderDayClasses(container, classes) {
    let lastEndTime = classes[0].start;
    let lunchStart = getLunchHour(state.currentSemester, state.currentBatch);
    let lunchEnd = lunchStart + 1;

    classes.forEach((cls, index) => {
      if (index > 0 && cls.start > lastEndTime) {
        const gapStart = lastEndTime;
        const gapEnd = cls.start;
        if (gapStart <= lunchStart && gapEnd >= lunchEnd) {
          if (lunchStart > gapStart) container.appendChild(createBreakCard(gapStart, lunchStart, "Break"));
          container.appendChild(createBreakCard(lunchStart, lunchEnd, "Lunch Break"));
          if (gapEnd > lunchEnd) container.appendChild(createBreakCard(lunchEnd, gapEnd, "Break"));
        } else {
          container.appendChild(createBreakCard(gapStart, gapEnd, "Break"));
        }
      }
      container.appendChild(createClassCard(cls));
      lastEndTime = cls.start + cls.duration;
    });
  }

  function createNoClassesCard() {
    const card = document.createElement('div');
    card.className = 'break-card';
    card.innerHTML = `<div class="break-header">No Classes Today! 🥳</div>`;
    return card;
  }

  function createClassCard(cls) {
    const teacherBatch = (cls.batchNames && cls.batchNames[0]) || state.currentBatch;
    const displayTeacher = getTeacherDisplayName(cls.teacher, cls._sem || state.currentSemester, teacherBatch);
    const displayTitle = getSubjectFullTitle(cls.title, cls.type) || cls.title;

    const card = document.createElement('div');
    card.className = `class-card type-${cls.type}`;
    card.dataset.startHour = cls.start.toString();
    card.dataset.day = cls.day.toString();

    // Store the original index for editing
    const clsIndex = state.currentSchedule.indexOf(cls);
    card.dataset.scheduleIndex = clsIndex.toString();

    let sharedBatchesHtml = '';
    if (state.isRoomMode) {
        sharedBatchesHtml = `<span class="info-badge">👥 ${cls.batchNames ? formatBatchRanges(cls.batchNames) : ''}</span>`;
    } else if (!state.isTeacherMode && !state.isCustomMode) {
        const shared = findSharedBatches(cls);
        if (shared.length > 0) {
            sharedBatchesHtml = `<span class="info-badge">👥 +${formatBatchRanges(shared)}</span>`;
        }
    }

    const roomBadgeHtml = state.isRoomMode ? '' : `<span class="info-badge" style="cursor:pointer; display:inline-flex; align-items:center;" onclick="window.showRoomPopup(event, '${cls.code}')">
            🏛 ${cls.code} <span class="info-icon">i</span>
        </span>`;

    const electiveTagHtml = cls.electiveCategory
      ? `<span class="info-badge elective-tag">${cls.electiveCategory.toUpperCase().replace('1', '-1')}</span>`
      : '';

    card.innerHTML = `
      <div class="time-slot">${formatTimeRange(cls.start, cls.duration)}</div>
      <div class="subject-name">${displayTitle}</div>
      <div class="card-footer">
        ${roomBadgeHtml}
        ${sharedBatchesHtml}
        ${electiveTagHtml}
        <span class="info-badge">👨‍🏫 ${displayTeacher}</span>
        <span class="info-badge">${cls.type.toUpperCase()}</span>
      </div>
    `;

    // In Custom Mode, short tap opens inline edit; hold (long-press) triggers SHIFT directly.
    // Otherwise simple tap opens details modal with SHIFT button.
    if (state.isCustomMode && clsIndex >= 0) {
      let pressTimer = null;
      let startX = 0;
      let startY = 0;
      let longPressed = false;

      const cancelPress = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      };

      const startPress = (clientX, clientY, target) => {
        if (target.closest('.info-badge[onclick]') || target.closest('.info-icon')) return;
        longPressed = false;
        startX = clientX;
        startY = clientY;
        cancelPress();
        pressTimer = setTimeout(() => {
          pressTimer = null;
          longPressed = true;
          if (navigator.vibrate) navigator.vibrate(25);
          enterShiftMode(cls);
        }, 480);
      };

      const movePress = (clientX, clientY) => {
        if (!pressTimer) return;
        if (Math.abs(clientX - startX) > 10 || Math.abs(clientY - startY) > 10) {
          cancelPress();
        }
      };

      card.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 1) {
          startPress(e.touches[0].clientX, e.touches[0].clientY, e.target);
        }
      }, { passive: true });
      card.addEventListener('touchmove', (e) => {
        if (e.touches && e.touches.length === 1) {
          movePress(e.touches[0].clientX, e.touches[0].clientY);
        }
      }, { passive: true });
      card.addEventListener('touchend', cancelPress);
      card.addEventListener('touchcancel', cancelPress);

      card.addEventListener('mousedown', (e) => {
        if (e.button === 0) startPress(e.clientX, e.clientY, e.target);
      });
      card.addEventListener('mousemove', (e) => movePress(e.clientX, e.clientY));
      card.addEventListener('mouseup', cancelPress);
      card.addEventListener('mouseleave', cancelPress);
      card.addEventListener('contextmenu', (e) => e.preventDefault());

      card.addEventListener('click', (e) => {
        if (longPressed) {
          longPressed = false;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.target.closest('.info-badge[onclick]') || e.target.closest('.info-icon')) return;
        e.stopPropagation();
        openInlineEdit(card, cls, clsIndex);
      });
    } else if (!state.isTeacherMode && !state.isRoomMode) {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.info-badge[onclick]') || e.target.closest('.info-icon')) return;
        e.stopPropagation();
        openDetailsModal(cls);
      });
    }

    return card;
  }

  function createBreakCard(start, end, title) {
    const breakCard = document.createElement('div');
    breakCard.className = 'break-card';
    breakCard.innerHTML = `
      <div class="break-header">${title}</div>
      <div class="break-time-text">${formatTimeRange(start, end - start)}</div>
    `;
    return breakCard;
  }

  // --- REPLACE 'renderDesktopView' IN app.js ---
  function renderDesktopView() {
    const table = document.querySelector('.weekly-table');
    // Safety check: if table doesn't exist, stop.
    if (!table) return;

    // 1. Grab parts DIRECTLY (Fixes "Nothing in table" issue)
    const thead = table.querySelector('thead');
    let tbody = table.querySelector('tbody');

    // If tbody is missing for some reason, create it
    if (!tbody) {
      tbody = document.createElement('tbody');
      table.appendChild(tbody);
    }

    const has8am = (state.currentSchedule || []).some(c => c.start < 9) ||
      (state.shiftMode && state.shiftMode.cls && state.shiftMode.cls.start < 9);
    const hours = has8am ? [8, 9, 10, 11, 12, 13, 14, 15, 16] : [9, 10, 11, 12, 13, 14, 15, 16];

    // ================= HEADER (Time Slots) =================
    thead.innerHTML = '';
    const headerRow = document.createElement('tr');

    // Corner Cell (Batch + "DAY")
    const corner = document.createElement('th');
    corner.id = 'table-corner-label';
    corner.style.zIndex = '65'; // Higher than others
    corner.style.position = 'relative'; // For absolute toggle button

    if (state.isTeacherMode) {
      corner.innerHTML = 'Day';
    } else {
      corner.innerHTML = `
             <div style="display: inline-block; font-size: 0.9rem; color: var(--accent-color); font-weight: 800; border: 1px solid var(--accent-color); background: rgba(187, 134, 252, 0.1); border-radius: 6px; padding: 1px 8px; margin-bottom: 2px; box-shadow: 0 2px 4px rgba(0,0,0,0.2); letter-spacing: 0.5px;">
                  ${state.currentBatch}
              </div>
              
        `;

      // Inject Table View Mode Toggle Button
      const toggleBtn = document.createElement('button');
      toggleBtn.id = 'mode-toggle-table';
      toggleBtn.className = 'corner-mode-btn ' + (state.isCustomMode ? 'custom-active' : '');
      toggleBtn.innerHTML = state.isCustomMode ? '✏️' : '📋';



      toggleBtn.style.fontSize = '0.9rem';
      toggleBtn.style.padding = '3px 6px';
      toggleBtn.title = 'Toggle Custom Mode';
      toggleBtn.onclick = (e) => { e.stopPropagation(); toggleCustomMode(); };

      corner.appendChild(toggleBtn);
    }
    headerRow.appendChild(corner);

    // Time Columns
    hours.forEach(h => {
      const th = document.createElement('th');
      const displayH = h % 12 || 12;
      th.innerHTML = `${displayH}:00`;
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);

    // ================= BODY (Days Mon-Sat) =================
    tbody.innerHTML = ''; // Clear previous content

    if (state.shiftMode) {
      renderShiftDesktopTable(tbody, hours);
      return;
    }

    const officialForCompare = (state.isCustomMode && !state.isTeacherMode && !state.isRoomMode)
      ? getOfficialSchedule(state.currentSemester, state.currentBatch)
      : null;

    for (let day = 1; day <= 6; day++) {
      const row = document.createElement('tr');
      row.setAttribute('data-day', day);

      // 1. Day Name (Sticky Left)
      const dayLabel = document.createElement('td');
      dayLabel.textContent = state.dayNames[day].substring(0, 3);
      dayLabel.className = 'day-col-header';
      row.appendChild(dayLabel);

      // 2. Class Slots
      let skipSlots = 0;
      let runningCell = null;
      let runningClasses = [];

      hours.forEach(hour => {
        const classesForSlot = state.currentSchedule.filter(s => s.day === day && s.start === hour);

        if (skipSlots > 0) {
          if (classesForSlot.length > 0) {
            runningClasses.push(...classesForSlot);
            const newCell = createTableCell(runningClasses, officialForCompare);
            newCell.colSpan = runningCell.colSpan;
            newCell.setAttribute('data-start-hour', runningCell.getAttribute('data-start-hour'));
            row.replaceChild(newCell, runningCell);
            runningCell = newCell;
          }
          skipSlots--;
          return;
        }

        if (classesForSlot.length > 0) {
          classesForSlot.sort((a, b) => b.duration - a.duration);
          const cls = classesForSlot[0];
          runningClasses = [...classesForSlot];

          const cell = createTableCell(runningClasses, officialForCompare);
          if (cls.duration > 1) {
            cell.colSpan = cls.duration;
            skipSlots = cls.duration - 1;
          }
          cell.setAttribute('data-start-hour', cls.start);
          row.appendChild(cell);
          runningCell = cell;
        } else {
          const cell = createEmptyTableCell(day, hour);
          cell.setAttribute('data-start-hour', hour);
          row.appendChild(cell);
          runningCell = null;
          runningClasses = [];
        }
      });

      tbody.appendChild(row);
    }

    // Bottom Hint
    const hintRow = document.createElement('tr');
    const hintCell = document.createElement('td');
    hintCell.colSpan = hours.length + 1;
    hintCell.style.cssText = "text-align: center; padding: 10px; opacity: 0.6; font-size: 0.8rem; border:none;";
    hintCell.textContent = "☝️ Tap any class block for details";
    hintRow.appendChild(hintCell);
    tbody.appendChild(hintRow);

    // Dynamically abbreviate Saturday -> Monday only if the table overflows vertically
    setTimeout(fitTableToViewport, 0);
  }
  function createEmptyTableCell(day, hour) {
    const cell = document.createElement('td');
    cell.setAttribute('data-day', day);
    let lunchHour = getLunchHour(state.currentSemester, state.currentBatch);
    if (hour === lunchHour) {
      cell.className = 'cell-break';
      cell.innerHTML = '<span style="font-size:0.6rem; opacity:0.5;">LUNCH</span>';
    }
    return cell;
  }
  function createTableCell(classes, officialList) {
    const isArray = Array.isArray(classes);
    const clsList = isArray ? classes : [classes];
    const cls = clsList[0];
    const extraCount = isArray ? classes.length - 1 : 0;

    const cell = document.createElement('td');
    cell.className = `cell-${cls.type}`;
    cell.style.cursor = 'pointer';
    cell.onclick = () => openDetailsModal(classes);

    const displayTitle = getSubjectFullTitle(cls.title, cls.type) || cls.title;
    const fullShort = displayTitle.includes('(') ? displayTitle.split('(')[0].trim() : displayTitle;
    const abbrevTitle = getTableShortTitle(displayTitle);

    let extraBatchesHtml = '';
    if (state.isRoomMode) {
        extraBatchesHtml = `<span class="cell-room" style="color:var(--text-muted); font-size: 0.65rem; display:block; margin-top:2px;">${cls.batchNames ? formatBatchRanges(cls.batchNames) : ''}</span>`;
    }

    let innerHtml = `
        <span class="cell-subject" title="${displayTitle}" data-full-title="${fullShort.replace(/"/g, '&quot;')}" data-short-title="${abbrevTitle.replace(/"/g, '&quot;')}">${fullShort}</span>
        ${state.isRoomMode ? '' : `<span class="cell-room">${cls.code}</span>`}
        ${extraBatchesHtml}
    `;

    if (extraCount > 0) {
      innerHtml += `<div style="position: absolute; top: 2px; right: 2px; background: rgba(0, 0, 0, 0.4); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 4px; color: #fff; font-size: 0.6rem; padding: 1px 3px; font-weight: bold;">+${extraCount}</div>`;
      cell.style.position = 'relative';
    }
    // Show edit indicator in custom mode ONLY when modified/moved/added vs official timetable
    if (
      state.isCustomMode &&
      !state.isTeacherMode &&
      !state.isRoomMode &&
      officialList &&
      clsList.some(c => isClassModifiedFromOfficial(c, officialList))
    ) {
      innerHtml += `<div class="cell-modified-pencil" style="position: absolute; bottom: 1px; right: 2px; font-size: 0.55rem; opacity: 0.85;">✏️</div>`;
      cell.style.position = 'relative';
    }
    cell.innerHTML = innerHtml;
    return cell; // <--- This is CRITICAL
  }
  function initializeBatchDropdown() {
    const availableSems = getAvailableSemesters();
    if (availableSems.length > 0 && !availableSems.includes(String(state.currentSemester))) {
      state.currentSemester = availableSems[0];
      Storage.set('selectedSemester', state.currentSemester);
    }

    const semBtn = document.getElementById('semester-trigger-btn');
    const semText = document.getElementById('semester-text');
    const semArrow = document.getElementById('semester-arrow');
    if (semText) semText.textContent = `Semester ${state.currentSemester}`;
    if (semBtn) {
      const locked = availableSems.length <= 1;
      semBtn.disabled = locked;
      semBtn.setAttribute('aria-disabled', locked ? 'true' : 'false');
      semBtn.classList.toggle('locked-sem', locked);
      if (semArrow) semArrow.style.display = locked ? 'none' : 'inline';
    }

    if (scheduleMap && scheduleMap[state.currentSemester] && !scheduleMap[state.currentSemester][state.currentBatch]) {
      const sortedBatches = Object.keys(scheduleMap[state.currentSemester]).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      );
      state.currentBatch = sortedBatches[0] || 'A1';
    }

    const current = state.currentBatch;
    const bSeries = (typeof batchSeries !== 'undefined' && batchSeries[state.currentSemester] && batchSeries[state.currentSemester][current]) ? batchSeries[state.currentSemester][current] : (/^[FEH]/.test(current) ? "128" : "62");
    const is128 = bSeries === "128";

    if (is128) {
      document.body.classList.add('series-128');
    } else {
      document.body.classList.remove('series-128');
    }

    const availableSeries = getAvailableSeries(state.currentSemester);
    const seriesTrigger = document.getElementById('series-trigger-btn');
    const seriesBtn = document.getElementById('series-text');
    const seriesArrow = document.getElementById('series-arrow');
    if (seriesBtn) seriesBtn.textContent = is128 ? "128 Series" : "62 Series";
    if (seriesTrigger) {
      const seriesLocked = availableSeries.length <= 1;
      seriesTrigger.disabled = seriesLocked;
      seriesTrigger.setAttribute('aria-disabled', seriesLocked ? 'true' : 'false');
      seriesTrigger.classList.toggle('locked-series', seriesLocked);
      if (seriesArrow) seriesArrow.style.display = seriesLocked ? 'none' : 'inline';
    }

    updateTriggerText();
    populateBatchGrid(is128 ? "128" : "62");
    updateElectivesTriggerUI();
  }

  function toggleSemester() {
    const semText = document.getElementById('semester-text');
    if (!semText) return;
    if (typeof scheduleMap === 'undefined') return;

    const availableSems = getAvailableSemesters();
    if (availableSems.length <= 1) return;

    let currentIndex = availableSems.indexOf(String(state.currentSemester));
    let nextIndex = (currentIndex + 1) % availableSems.length;
    let nextSem = availableSems[nextIndex];

    state.currentSemester = nextSem;
    Storage.set('selectedSemester', nextSem);
    semText.textContent = `Semester ${nextSem}`;

    const semBatches = Object.keys(scheduleMap[nextSem] || {}).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
    if (semBatches.length > 0) {
      selectBatch(semBatches[0]);
    } else {
      populateBatchGrid();
    }
    initializeBatchDropdown();
    maybePromptElectives(nextSem, state.currentBatch);
  }

  function toggleSeries() {
    const availableSeries = getAvailableSeries(state.currentSemester);
    if (availableSeries.length <= 1) return;

    const seriesText = document.getElementById('series-text');
    if (!seriesText) return;

    const isCurrently62 = seriesText.textContent.includes("62");
    const newType = isCurrently62 ? "128" : "62";

    if (newType === "128") {
      document.body.classList.add('series-128');
    } else {
      document.body.classList.remove('series-128');
    }

    seriesText.textContent = `${newType} Series`;
    populateBatchGrid(newType);
  }

  function toggleBatchGrid(forceState) {
    const grid = document.getElementById('floating-batch-grid');
    if (!grid) return;
    if (typeof forceState === 'boolean') {
      forceState ? grid.classList.remove('hidden') : grid.classList.add('hidden');
    } else {
      grid.classList.toggle('hidden');
    }
  }
  function populateBatches() {
    const batchSelect = document.getElementById("batch-select");
    batchSelect.innerHTML = "";

    const is128 = toggleCheckbox.checked;

    let hasData = false;

    // Read from the new nested object!
    const semData = scheduleMap || {};

    Object.keys(semData).sort().forEach(batch => {
      const bSeries = (typeof batchSeries !== 'undefined' && batchSeries[state.currentSemester] && batchSeries[state.currentSemester][batch]) ? batchSeries[state.currentSemester][batch] : (/^[FEH]/.test(batch) ? "128" : "62");
      if ((is128 && bSeries === "128") || (!is128 && bSeries === "62")) {
        const option = document.createElement("option");
        option.value = batch;
        option.textContent = `Batch ${batch}`;
        batchSelect.appendChild(option);
        hasData = true;
      }
    });

    if (!hasData) {
      batchSelect.innerHTML = '<option value="">NO DATA</option>';
    }

  }
  function populateBatchGrid(forcedType) {
    const grid = document.getElementById('floating-batch-grid');
    const seriesText = document.getElementById('series-text');
    const type = forcedType || (seriesText?.textContent.includes("128") ? "128" : "62");
    if (!grid || typeof scheduleMap === 'undefined') return;
    grid.innerHTML = '';

    const semData = scheduleMap[state.currentSemester] || {};
    const allBatches = Object.keys(semData);

    const filteredBatches = allBatches.filter(b => {
      const bSeries = (typeof batchSeries !== 'undefined' && batchSeries[state.currentSemester] && batchSeries[state.currentSemester][b]) ? batchSeries[state.currentSemester][b] : "62";
      return type === bSeries;
    }).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );

    filteredBatches.forEach(bName => {
      const div = document.createElement('div');
      div.className = `batch-grid-item ${bName === state.currentBatch ? 'active' : ''}`;
      div.textContent = bName;
      div.onclick = (e) => {
        e.stopPropagation();
        selectBatch(bName);
        toggleBatchGrid(false);
      };
      grid.appendChild(div);
    });

    if (filteredBatches.length === 0) {
      grid.innerHTML = '<div style="grid-column:1/-1; text-align:center; opacity:0.5; padding:10px;">No Data</div>';
    }
    updateGridSelection();
  }

  function updateTriggerText() {
    const btnText = document.getElementById('trigger-text');
    if (btnText) btnText.textContent = state.currentBatch;
  }

  function updateGridSelection() {
    document.querySelectorAll('.batch-btn').forEach(btn => {
      btn.classList.remove('active-batch');
      if (btn.textContent === state.currentBatch) {
        btn.classList.add('active-batch');
      }
    });
  }

  function selectBatch(batchName) {
    if (!batchName) return;

    if (state.shiftMode) {
      state.shiftMode = null;
      const banner = document.getElementById('shift-mode-banner');
      if (banner) banner.classList.add('hidden');
    }

    state.currentBatch = batchName;
    Storage.set('selectedBatch', batchName);
    state.reminderDismissedFor = null;

    const bSeries = (typeof batchSeries !== 'undefined' && batchSeries[state.currentSemester] && batchSeries[state.currentSemester][batchName]) ? batchSeries[state.currentSemester][batchName] : (/^[FEH]/.test(batchName) ? "128" : "62");
    const is128 = bSeries === "128";
    if (is128) {
      document.body.classList.add('series-128');
    } else {
      document.body.classList.remove('series-128');
    }
    const seriesBtn = document.getElementById('series-text');
    if (seriesBtn) seriesBtn.textContent = is128 ? "128 Series" : "62 Series";

    if (state.isCustomMode) {
      state.currentSchedule = CustomSchedule.ensureClone(state.currentSemester, batchName);
    } else {
      state.currentSchedule = getOfficialSchedule(state.currentSemester, batchName);
    }

    updateTriggerText();
    updateElectivesTriggerUI();
    populateBatchGrid(is128 ? "128" : "62");
    BatchScroller.init();
    renderInitialViews();

    updateGridSelection();
    renderMobileView();
    renderDesktopView();

    setTimeout(() => {
      highlightActiveClass();
      jumpToDay(state.currentDayIndex);
    }, 50);
  }

  // ==================== VIEW MODE ====================
  // Add "closePanel = true" as a default parameter
  function setViewMode(mode, closePanel = true) {
    state.currentView = mode;
    Storage.set('preferredView', mode);

    document.querySelectorAll('#btn-swipe, #btn-table').forEach(btn => btn.classList.remove('active'));
    const activeBtn = document.getElementById(`btn-${mode}`);
    if (activeBtn) activeBtn.classList.add('active');

    const fab = document.getElementById('floating-add-btn');
    const camBtn = document.getElementById('camera-btn');

    if (mode === 'swipe') {
      dom.timetableContainer.classList.remove('hidden-view');
      dom.compactContainer.classList.add('hidden-view');

      if (fab) fab.style.display = state.isCustomMode ? 'flex' : 'none';
      if (camBtn) camBtn.style.display = 'none';

      // Instant snap for Swipe View
      setTimeout(() => {
        handleResize();
        jumpToDay(state.currentDayIndex, false);
      }, 10);

      if (!state.isTeacherMode) {
        const jumpGroup = document.getElementById('jump-to-day-group');
        if (jumpGroup) {
          jumpGroup.style.visibility = 'visible';
          jumpGroup.style.opacity = '1';
          jumpGroup.style.height = 'auto';
        }
      }
    } else {
      dom.timetableContainer.classList.add('hidden-view');
      dom.compactContainer.classList.remove('hidden-view');

      if (fab) fab.style.display = 'none';
      if (camBtn) camBtn.style.display = 'flex';

      if (!state.isTeacherMode) {
        const jumpGroup = document.getElementById('jump-to-day-group');
        if (jumpGroup) {
          jumpGroup.style.visibility = 'hidden';
          jumpGroup.style.opacity = '0';
          jumpGroup.style.height = '0';
        }
      }
      setTimeout(fitTableToViewport, 20);
    }

    updateShiftBatchStripUI();

    // UPDATE HERE: Only close the filter panel if closePanel is true
    if (closePanel && dom.filterPanel && dom.filterPanel.classList.contains('expanded')) {
      toggleFilterPanel();
    }
  }

    



  // ==================== NAVIGATION ====================
  // REPLACE 'jumpToDay' in app.js
  function jumpToDay(index, animate = true) { // <--- Added 'animate' parameter (Default: true)
    if (index < 0 || index >= state.totalDays) return;
    state.currentDayIndex = index;
    const trackWidth = dom.timetableContainer ? dom.timetableContainer.offsetWidth : window.innerWidth;
    state.currentTranslate = index * -trackWidth;
    state.prevTranslate = state.currentTranslate;

    if (dom.daysTrack) {
      if (animate) {
        // Normal Swipe Animation
        dom.daysTrack.style.transition = 'transform 0.3s cubic-bezier(0.25, 0.8, 0.5, 1)';
      } else {
        // INSTANT JUMP (No Animation)
        dom.daysTrack.style.transition = 'none';
      }
      dom.daysTrack.style.transform = `translateX(${state.currentTranslate}px)`;
    }

    // Update Active Button State
    document.querySelectorAll('.day-btn').forEach(btn => {
      btn.classList.toggle('active-day', parseInt(btn.dataset.day) === index + 1);
    });
  }

  function manualJumpToDay(dayNumber) {
    jumpToDay(dayNumber - 1);
  }

  // REPLACE 'highlightActiveClass' in app.js
  function highlightActiveClass() {
    if (state.shiftMode) return;
    // 1. Cleanup old highlights
    document.querySelectorAll('.active-now').forEach(el => el.classList.remove('active-now'));
    document.querySelectorAll('.active-day-row').forEach(el => el.classList.remove('active-day-row'));

    const now = new Date();
    const currentDay = now.getDay();
    let currentHour = now.getHours();
    const currentMinute = now.getMinutes();

    // Logic: If it is past X:50, highlight the NEXT hour class
    if (currentMinute >= 50) {
      currentHour += 1;
    }

    if (currentDay >= 1 && currentDay <= 6) {
      // --- A. TABLE VIEW: Highlight Row ---
      const dayRow = document.querySelector(`.weekly-table tr[data-day="${currentDay}"]`);
      if (dayRow) {
        dayRow.classList.add('active-day-row');
      }

      // --- B. FIND THE ACTIVE CLASS DATA ---
      const activeClass = state.currentSchedule.find(cls =>
        cls.day === currentDay &&
        currentHour >= cls.start &&
        currentHour < (cls.start + cls.duration)
      );

      if (activeClass) {
        // 1. Handle Swipe Card View (Unchanged)
        const dayView = document.querySelector(`#day-${currentDay}`);
        if (dayView) {
          const card = dayView.querySelector(`.class-card[data-start-hour="${activeClass.start}"]`);
          if (card) {
            card.classList.add('active-now');
            if (!state.isDragging) {
              if (state.currentDayIndex !== (currentDay - 1)) {
                jumpToDay(currentDay - 1, false); // Instant jump
              }
              // Scroll card into view
              setTimeout(() => {
                card.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }, 100);
            }
          }
        }

        // 2. Handle Table View Cell (UPDATED WITH NAVIGATION)
        if (dayRow) {
          const cell = dayRow.querySelector(`td[data-start-hour="${activeClass.start}"]`);
          if (cell) {
            cell.classList.add('active-now');

            // === NEW: Horizontal Auto-Scroll ===
            const container = document.getElementById('compact-container');
            // Only scroll if Table View is currently visible
            if (container && !container.classList.contains('hidden-view')) {
              // Calculate center position: Cell Position - Half Screen Width + Half Cell Width
              const scrollTarget = cell.offsetLeft - (container.clientWidth / 2) + (cell.clientWidth / 2);

              container.scrollTo({
                left: scrollTarget,
                behavior: 'smooth' // Smooth scroll to the right time column
              });
            }
          }
        }
      }
    }
  }

  function startActiveHighlighting() {
    highlightActiveClass();
    state.activeHighlightInterval = setInterval(highlightActiveClass, 60000);
  }

  // ==================== SWIPE LOGIC ====================
  function handleTouchStart(e) {
    if (state.currentView !== 'swipe') return;
    const touch = e.touches[0];
    startDrag(touch.clientX, touch.clientY);
    const dayView = document.querySelector(`#day-${state.currentDayIndex + 1}`);
    if (dayView) {
      state.initialScrollTop = dayView.scrollTop;
      state.isVerticalScrollPossible = dayView.scrollHeight > dayView.clientHeight;
      state.isVerticalScroll = false;
    }
  }

  function handleTouchMove(e) {
    if (!state.isDragging || state.currentView !== 'swipe') return;
    const touch = e.touches[0];
    const deltaX = Math.abs(touch.clientX - state.startX);
    const deltaY = Math.abs(touch.clientY - state.startY);
    if (state.isVerticalScrollPossible && deltaY > deltaX) {
      state.isVerticalScroll = true;
      state.isDragging = false;
      if (dom.timetableContainer) dom.timetableContainer.style.cursor = 'default';
      return;
    }
    if (deltaX > 5) {
      e.preventDefault();
      moveDrag(touch.clientX);
    }
  }

  function handleTouchEnd() {
    if (!state.isVerticalScroll) endDrag();
    else {
      state.isDragging = false;
      state.isVerticalScroll = false;
      if (dom.timetableContainer) dom.timetableContainer.style.cursor = 'grab';
    }
  }

  function handleMouseStart(e) {
    // --- FIX: Allow Middle-Click Auto-Scroll (Button 1) ---
    if (e.button === 1) return;

    if (state.currentView !== 'swipe') return;
    e.preventDefault();
    startDrag(e.clientX, e.clientY);
  }
  function handleMouseMove(e) { if (state.isDragging) { e.preventDefault(); moveDrag(e.clientX); } }
  function handleMouseEnd() { endDrag(); }
  function handleMouseLeave() { if (state.isDragging) endDrag(); }

  function startDrag(x, y) {
    state.isDragging = true;
    state.startX = x;
    state.startY = y;
    if (dom.daysTrack) dom.daysTrack.style.transition = 'none';
  }

  function moveDrag(x) {
    state.currentTranslate = state.prevTranslate + (x - state.startX);
    if (dom.daysTrack) dom.daysTrack.style.transform = `translateX(${state.currentTranslate}px)`;
  }

  function endDrag() {
    if (!state.isDragging) return;
    state.isDragging = false;
    const movedBy = state.currentTranslate - state.prevTranslate;
    const containerWidth = dom.timetableContainer ? dom.timetableContainer.offsetWidth : window.innerWidth;
    const threshold = containerWidth / 4;

    if (movedBy < -threshold) {
      state.currentDayIndex = (state.currentDayIndex < state.totalDays - 1) ? state.currentDayIndex + 1 : 0;
    } else if (movedBy > threshold) {
      state.currentDayIndex = (state.currentDayIndex > 0) ? state.currentDayIndex - 1 : state.totalDays - 1;
    }
    jumpToDay(state.currentDayIndex);
  }

  // ==================== MODAL LOGIC ====================

  function openRoomModal(code, location) {
    const modal = document.getElementById('details-modal');
    if (!modal) return;

    // 1. Set Data
    document.getElementById('modal-subject').textContent = code; // e.g. "TS12"
    document.getElementById('modal-time').textContent = "Room Detail"; // Subtitle

    // 2. Hide Irrelevant Fields (Type, Teacher, Batch)
    const typeRow = document.getElementById('modal-type') ? document.getElementById('modal-type').parentElement : null;
    const teacherRow = document.getElementById('modal-teacher') ? document.getElementById('modal-teacher').parentElement : null;
    const batchRow = document.getElementById('modal-batch') ? document.getElementById('modal-batch').parentElement : null;

    if (typeRow) typeRow.style.display = 'none';
    if (teacherRow) teacherRow.style.display = 'none';
    if (batchRow) batchRow.style.display = 'none';

    // 3. Show Venue
    const roomRow = document.getElementById('modal-venue-row');
    if (roomRow) roomRow.style.display = 'flex';
    document.getElementById('modal-room').textContent = location;

    // 4. Show Modal
    modal.classList.remove('hidden-modal');
    modal.setAttribute('aria-hidden', 'false');

    // 5. Close Handlers
    const closeBtn = document.getElementById('modal-close-btn');
    closeBtn.onclick = () => {
      closeModal();
      resetModalFields(); // Reset for next time
    };
    modal.onclick = (e) => {
      if (e.target === modal) {
        closeModal();
        resetModalFields();
      }
    };
  }

  // --- HELPER: Reset Hidden Fields ---
  function resetModalFields() {
    const typeRow = document.getElementById('modal-type') ? document.getElementById('modal-type').parentElement : null;
    const teacherRow = document.getElementById('modal-teacher') ? document.getElementById('modal-teacher').parentElement : null;
    const batchRow = document.getElementById('modal-batch') ? document.getElementById('modal-batch').parentElement : null;

    if (typeRow) typeRow.style.display = 'flex';
    if (teacherRow) teacherRow.style.display = 'flex';
    if (batchRow) batchRow.style.display = 'flex';
  }

  function openDetailsModal(classes) {
    const modal = document.getElementById('details-modal');
    if (!modal) return;

    resetModalFields();

    const isArray = Array.isArray(classes);
    const clsList = isArray ? classes : [classes];
    const primaryCls = clsList[0];

    let subjectHtml = '';
    let typeHtml = '';
    let teacherHtml = '';
    let roomHtml = '';

    clsList.forEach((cls, index) => {
      const rawTitle = cls.title;
      const isFormatted = rawTitle.includes('(');
      const displayTitle = isFormatted ? rawTitle : (getSubjectFullTitle(rawTitle, cls.type) || rawTitle);
      const teacherBatch = (cls.batchNames && cls.batchNames[0]) || state.currentBatch;
    const displayTeacher = getTeacherDisplayName(cls.teacher, cls._sem || state.currentSemester, teacherBatch);

      const sep = index > 0 ? '<div style="height: 1px; background: rgba(255,255,255,0.1); margin: 6px 0;"></div>' : '';
      const typeLabel = cls.type.charAt(0).toUpperCase() + cls.type.slice(1);
      const elecSuffix = cls.electiveCategory ? ` (${cls.electiveCategory.toUpperCase().replace('1', '-1')})` : '';

      subjectHtml += `${sep}<div>${displayTitle}</div>`;
      typeHtml += `${sep}<div>${typeLabel}${elecSuffix}</div>`;
      teacherHtml += `${sep}<div>${displayTeacher}</div>`;
      roomHtml += `${sep}<div>${cls.code} <span class="modal-glow-btn" onclick="window.showRoomPopup(event, '${cls.code}')">i</span></div>`;
    });

    const displayTime = formatTimeRange(primaryCls.start, primaryCls.duration);

    let displayBatch = state.currentBatch;
    
    if (primaryCls.batchNames && Array.isArray(primaryCls.batchNames)) {
      // Handles Teacher and Room modes
      displayBatch = formatBatchRanges(primaryCls.batchNames);
    } else if (!state.isTeacherMode && !state.isRoomMode) {
      // Handles standard & custom Student mode to show shared batches
      const shared = findSharedBatches(primaryCls, true);
      if (shared.length === 1) {
        displayBatch = `${state.currentBatch} + ${shared[0]}`;
      } else if (shared.length > 1) {
        displayBatch = formatBatchRanges([state.currentBatch, ...shared]);
      }
    }

    document.getElementById('modal-subject').innerHTML = subjectHtml;
    document.getElementById('modal-time').textContent = displayTime;
    document.getElementById('modal-type').innerHTML = typeHtml;
    document.getElementById('modal-teacher').innerHTML = teacherHtml;
    document.getElementById('modal-batch').textContent = displayBatch;

    const roomEl = document.getElementById('modal-room');
    roomEl.innerHTML = roomHtml;

    // Add edit and add buttons in Custom Mode
    const modalContent = modal.querySelector('.modal-content');
    // Remove any old edit/add/shift buttons
    modalContent.querySelectorAll('.modal-edit-btn, .modal-add-btn, .modal-edit-container, .modal-shift-actions').forEach(el => el.remove());

    // Add Gemini/Antigravity glass SHIFT button in standard student view
    if (!state.isCustomMode && !state.isTeacherMode && !state.isRoomMode) {
      const shiftContainer = document.createElement('div');
      shiftContainer.className = 'modal-shift-actions';

      if (clsList.length === 1) {
        const shiftBtn = document.createElement('button');
        shiftBtn.type = 'button';
        shiftBtn.className = 'shift-btn';
        shiftBtn.innerHTML = '<span class="shift-btn-sparkle">✦</span> <span>SHIFT<sup class="shift-btn-tm">™</sup></span>';
        shiftBtn.onclick = (e) => {
          e.stopPropagation();
          closeModal();
          enterShiftMode(clsList[0]);
        };
        shiftContainer.appendChild(shiftBtn);
      } else {
        clsList.forEach(cls => {
          const rawTitle = cls.title;
          const displayTitle = rawTitle.includes('(') ? rawTitle : (getSubjectFullTitle(rawTitle, cls.type) || rawTitle);
          const shortTitle = displayTitle.includes('(') ? displayTitle.split('(')[0].trim() : displayTitle;

          const row = document.createElement('div');
          row.className = 'shift-btn-row';

          const lbl = document.createElement('span');
          lbl.className = 'shift-btn-row-label';
          lbl.textContent = shortTitle;

          const shiftBtn = document.createElement('button');
          shiftBtn.type = 'button';
          shiftBtn.className = 'shift-btn shift-btn-compact';
          shiftBtn.innerHTML = '<span class="shift-btn-sparkle">✦</span> <span>SHIFT<sup class="shift-btn-tm">™</sup></span>';
          shiftBtn.onclick = (e) => {
            e.stopPropagation();
            closeModal();
            enterShiftMode(cls);
          };

          row.appendChild(lbl);
          row.appendChild(shiftBtn);
          shiftContainer.appendChild(row);
        });
      }

      modalContent.appendChild(shiftContainer);
    }

    if (state.isCustomMode) {
      // Create SHIFT + Edit action row for EACH class in the cell
      const editContainer = document.createElement('div');
      editContainer.className = 'modal-edit-container';
      editContainer.style.cssText = 'display: flex; flex-direction: column; gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.1);';

      clsList.forEach((cls) => {
        const clsIndex = state.currentSchedule.indexOf(cls);
        if (clsIndex < 0) return;

        const displayTitle = getSubjectFullTitle(cls.title, cls.type) || cls.title;
        const shortTitle = displayTitle.includes('(') ? displayTitle.split('(')[0].trim() : displayTitle;

        if (clsList.length > 1) {
          const label = document.createElement('span');
          label.textContent = shortTitle;
          label.style.cssText = 'font-size: 0.74rem; color: var(--text-muted); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: -4px;';
          editContainer.appendChild(label);
        }

        const editRow = document.createElement('div');
        editRow.className = 'modal-edit-row-actions';

        if (!state.isTeacherMode && !state.isRoomMode) {
          const shiftBtn = document.createElement('button');
          shiftBtn.type = 'button';
          shiftBtn.className = 'shift-btn shift-btn-edit-row';
          shiftBtn.innerHTML = '<span class="shift-btn-sparkle">✦</span> <span>SHIFT<sup class="shift-btn-tm">™</sup></span>';
          shiftBtn.onclick = (e) => {
            e.stopPropagation();
            closeModal();
            enterShiftMode(cls);
          };
          editRow.appendChild(shiftBtn);
        }

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'modal-edit-btn modal-edit-btn-inline';
        editBtn.innerHTML = '✏️';
        editBtn.title = `Edit ${shortTitle}`;
        editBtn.onclick = (e) => {
          e.stopPropagation();
          closeModal();
          openModalEdit(cls, clsIndex);
        };

        editRow.appendChild(editBtn);
        editContainer.appendChild(editRow);
      });

      modalContent.appendChild(editContainer);

      // Top Right Add (+) Button
      const addBtn = document.createElement('button');
      addBtn.className = 'modal-add-btn';
      addBtn.innerHTML = '➕';
      addBtn.title = 'Add new class';
      addBtn.onclick = (e) => {
        e.stopPropagation();
        closeModal();
        openAddClassForm(primaryCls.day);
      };
      modalContent.appendChild(addBtn);
    }

    modal.classList.remove('hidden-modal');
    modal.setAttribute('aria-hidden', 'false');
    const closeBtn = document.getElementById('modal-close-btn');
    closeBtn.onclick = closeModal;
    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };
  }

  function closeModal() {
    const modal = document.getElementById('details-modal');
    if (modal) {
      modal.classList.add('hidden-modal');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  // --- NEW HELPER: The "Glass Wall" Manager ---
  function manageBackdrop(shouldShow) {
    let backdrop = document.getElementById('filter-backdrop');

    if (shouldShow) {
      if (!backdrop) {
        backdrop = document.createElement('div');
        backdrop.id = 'filter-backdrop';
        // z-index 1050: Above Table, Below Header
        backdrop.style.cssText = `
                position: fixed; 
                top: 0; 
                left: 0; 
                width: 100vw; 
                height: 100vh; 
                z-index: 1050; 
                background: transparent; 
                touch-action: none;
                cursor: default;
            `;

        // The "Closer" Function
        const closeAndBlock = (e) => {
          e.preventDefault();
          e.stopPropagation(); // <--- CRITICAL: Stops click from hitting table

          if (state.isTeacherMode) {
            toggleTeacherMode();
          } else {
            toggleFilterPanel();
          }
        };

        backdrop.addEventListener('click', closeAndBlock);
        backdrop.addEventListener('touchstart', closeAndBlock, { passive: false });
        backdrop.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
        document.body.appendChild(backdrop);
      }
    } else {
      if (backdrop) backdrop.remove();
    }
  }

  // ==================== UI CONTROLS ====================
  // REPLACE 'toggleFilterPanel' in app.js
  function toggleFilterPanel() {
    if (state.isTeacherMode) {
      toggleTeacherMode();
      return;
    }

    const isExpanded = dom.filterPanel.classList.toggle('expanded');

    if (isExpanded) {
      const computedStyle = window.getComputedStyle(dom.filterPanel);
      if (computedStyle.position === 'static') dom.filterPanel.style.position = 'relative';
      dom.filterPanel.style.zIndex = '1060';
    } else {
      dom.filterPanel.style.zIndex = '';
      dom.filterPanel.style.position = '';
    }

    if (dom.filterArrow) {
      dom.filterArrow.textContent = isExpanded ? '▲' : '▼';
    }

    toggleBatchGrid(false);

    // THE FIX: Turn on the glass wall
    manageBackdrop(isExpanded);
  }

  function handleOutsideClick(e) {
    const filterPanel = dom.filterPanel;
    const toggleBtn = document.querySelector('.filter-toggle-btn');
    const teacherBtn = document.getElementById('teacher-mode-btn');
    if (filterPanel && filterPanel.classList.contains('expanded')) {
      if (!filterPanel.contains(e.target) && !toggleBtn.contains(e.target) && !teacherBtn.contains(e.target)) {
        toggleFilterPanel();
      }
    }

    // Cancel any open inline edits if clicking outside a class card
    if (!e.target.closest('.class-card')) {
      document.querySelectorAll('.class-card .edit-btn-cancel').forEach(btn => btn.click());
    }
  }

  function toggleTheme() {
    const current = document.body.getAttribute('data-theme');
    const newTheme = current === 'dark' ? 'light' : 'dark';
    document.body.setAttribute('data-theme', newTheme);
    Storage.set('theme', newTheme);
    const btn = document.getElementById('theme-btn');
    if (btn) btn.textContent = newTheme === 'dark' ? '☀' : '🌙';
  }

  // REPLACE 'handleResize' in app.js
  function handleResize() {
    // Pass 'false' to make it instant
    jumpToDay(state.currentDayIndex, false);
    if (state.currentView === 'table') fitTableToViewport();
  }

  function handleKeyboardNavigation(e) {
    if (e.key === 'Escape' && state.shiftMode) {
      exitShiftMode();
      return;
    }
    if (state.currentView !== 'swipe') return;
    if (e.key === 'ArrowRight') jumpToDay(state.currentDayIndex < 5 ? state.currentDayIndex + 1 : 0);
    if (e.key === 'ArrowLeft') jumpToDay(state.currentDayIndex > 0 ? state.currentDayIndex - 1 : 5);
  }

  // ==================== TEACHER MODE ====================
  // REPLACE 'toggleTeacherMode' in app.js
  function toggleTeacherMode() {
    if (state.shiftMode) exitShiftMode();
    state.isRoomMode = false;
    state.isTeacherMode = !state.isTeacherMode;
    updateElectiveReminderPill();
    const btn = document.getElementById('teacher-mode-btn');
    const studentControls = document.getElementById('student-controls');
    const teacherControls = document.getElementById('teacher-controls');

    if (btn) btn.classList.toggle('active-mode', state.isTeacherMode);

    if (state.isTeacherMode) {
      // --- OPEN MODE ---
      const activeSeries = getActiveSeries();
      state.searchSeries = activeSeries;
      state.searchReturnBatch = state.currentBatch;

      if (studentControls) studentControls.classList.add('hidden');
      if (teacherControls) teacherControls.classList.remove('hidden');

      const searchInput = document.getElementById('teacher-search');
      if (searchInput) {
        searchInput.placeholder = activeSeries === '128'
          ? 'Search 128 Series (e.g. ANK, Anuj, 3083)...'
          : 'Search 62 Series (e.g. ANK, Manoj, G2)...';
      }

      if (dom.filterPanel) {
        dom.filterPanel.classList.add('expanded');
        dom.filterPanel.style.zIndex = '1060';
        if (dom.filterArrow) dom.filterArrow.textContent = '▲';
      }
      setTimeout(() => {
        if (searchInput) searchInput.focus();
      }, 300);

    } else {
      // --- CLOSE MODE ---
      if (studentControls) studentControls.classList.remove('hidden');
      if (teacherControls) teacherControls.classList.add('hidden');

      const viewModeButtons = document.querySelector('#view-mode-group .filter-options');
      const jumpToDayButtons = document.querySelector('#jump-to-day-group .filter-options');
      if (viewModeButtons) { viewModeButtons.style.visibility = 'visible'; viewModeButtons.style.opacity = '1'; }
      if (jumpToDayButtons) { jumpToDayButtons.style.visibility = 'visible'; jumpToDayButtons.style.opacity = '1'; }

      const searchInput = document.getElementById('teacher-search');
      const searchList = document.getElementById('search-suggestions');
      if (searchInput) searchInput.value = '';
      if (searchList) searchList.innerHTML = '';

      if (dom.filterPanel) {
        dom.filterPanel.classList.remove('expanded');
        if (dom.filterArrow) dom.filterArrow.textContent = '▼';
      }

      const restoreBatch = state.searchReturnBatch || state.currentBatch;
      state.searchReturnBatch = null;
      state.searchSeries = null;
      selectBatch(restoreBatch);
    }

    // THE FIX: Turn on the glass wall here too!
    manageBackdrop(state.isTeacherMode);
  }

  // REPLACE 'initTeacherSearch' in app.js
  function initTeacherSearch() {
    const input = document.getElementById('teacher-search');
    const list = document.getElementById('search-suggestions');
    if (!input || !list) return;

    const toggleOtherGroups = (show) => {
      const group2 = document.getElementById('view-mode-group');
      const group3 = document.getElementById('jump-to-day-group');
      const displayValue = show ? 'flex' : 'none';
      if (group2) group2.style.display = displayValue;
      if (group3) group3.style.display = displayValue;

      if (!show) {
        list.style.position = 'relative';
        list.style.boxShadow = 'none';
        list.style.border = 'none';
      } else {
        list.style.position = '';
        list.style.boxShadow = '';
        list.style.border = '';
      }
    };

    let otherRevealed = false;
    let activeSeriesCtx = '62';
    let otherSeriesCtx = '128';
    let otherMatchesCtx = [];
    let atBottomOnTouchStart = false;
    let touchStartY = 0;
    let atBottomScrollTime = 0;

    const isListAtBottom = () =>
      list.scrollHeight <= list.clientHeight + 4 ||
      (list.scrollTop + list.clientHeight) >= (list.scrollHeight - 4);

    const buildSeriesMatches = (series, val, activeSem) => {
      const teacherMap = new Map();
      const roomSet = new Set();

      const collectFromSlot = (cls, semKey) => {
        const rawTeachers = (cls.teacher || '').split(/[,/]+/).map(t => t.trim()).filter(Boolean);
        rawTeachers.forEach(tCode => {
          if (tCode.toUpperCase() === 'TBA') return;
          if (!teacherMap.has(tCode)) {
            const semDict = (typeof facultyBySem !== 'undefined' && facultyBySem[semKey] && facultyBySem[semKey][series]) || null;
            const campusDict = series === '128'
              ? (typeof facultyNames128 !== 'undefined' ? facultyNames128 : null)
              : (typeof facultyNames !== 'undefined' ? facultyNames : null);
            const fullName = (semDict && (semDict[tCode] || semDict[tCode.toUpperCase()]))
              || (campusDict && (campusDict[tCode] || campusDict[tCode.toUpperCase()]))
              || tCode;
            teacherMap.set(tCode, fullName);
          }
        });
        const rawRooms = (cls.code || '').split(',').map(r => r.trim()).filter(Boolean);
        rawRooms.forEach(rCode => {
          if (rCode.toUpperCase() !== 'TBA') roomSet.add(rCode);
        });
      };

      if (typeof scheduleMap !== 'undefined') {
        Object.keys(scheduleMap).forEach(semKey => {
          const semBatches = scheduleMap[semKey] || {};
          Object.keys(semBatches).forEach(batchKey => {
            if (getBatchSeriesFor(semKey, batchKey) !== series) return;
            semBatches[batchKey].forEach(cls => collectFromSlot(cls, semKey));
          });
        });
      }
      if (typeof electivesConfig !== 'undefined' && electivesConfig) {
        Object.entries(electivesConfig).forEach(([semKey, cfg]) => {
          Object.values(cfg.options || {}).forEach(opts => {
            opts.forEach(opt => {
              (opt.slots || []).forEach(slot => {
                if ((slot.batches || []).some(b => getBatchSeriesFor(semKey, b) === series)) {
                  collectFromSlot(slot, semKey);
                }
              });
            });
          });
        });
      }

      const activeSemDict = (typeof facultyBySem !== 'undefined' && facultyBySem[activeSem] && facultyBySem[activeSem][series]) || null;
      const results = [];

      teacherMap.forEach((fallbackName, code) => {
        const displayName = (activeSemDict && (activeSemDict[code] || activeSemDict[code.toUpperCase()])) || fallbackName;
        results.push({ type: 'teacher', code, name: displayName, source: series });
      });
      roomSet.forEach(code => {
        const loc = (typeof ROOM_LOCATIONS !== 'undefined' && ROOM_LOCATIONS[code])
          ? ROOM_LOCATIONS[code]
          : `JIIT-${series}`;
        results.push({ type: 'room', code, name: loc, source: series });
      });

      const matches = results.filter(item =>
        item.code.toLowerCase().includes(val) ||
        item.name.toLowerCase().includes(val)
      );
      matches.sort((a, b) => {
        const aCodeStart = a.code.toLowerCase().startsWith(val);
        const bCodeStart = b.code.toLowerCase().startsWith(val);
        if (aCodeStart && !bCodeStart) return -1;
        if (!aCodeStart && bCodeStart) return 1;
        return a.name.localeCompare(b.name);
      });
      return matches;
    };

    const appendSuggestionItem = (item) => {
      const div = document.createElement('div');
      div.className = 'suggestion-item';

      const finishSelection = () => {
        list.innerHTML = '';
        otherRevealed = false;
        otherMatchesCtx = [];

        if (dom.filterPanel) {
          dom.filterPanel.classList.remove('expanded');
          dom.filterPanel.style.zIndex = '';
          dom.filterPanel.style.position = '';
        }
        if (dom.filterArrow) dom.filterArrow.textContent = '▼';

        if (typeof manageBackdrop === 'function') manageBackdrop(false);
        setTimeout(() => toggleOtherGroups(true), 300);
      };

      if (item.type === 'teacher') {
        div.innerHTML = `<span class="s-code">${item.code}</span> <span class="s-name">${item.name}</span>`;
        div.onclick = () => {
          loadTeacherSchedule(item.code, item.name, item.source);
          input.value = `${item.name} (${item.code})`;
          finishSelection();
        };
      } else {
        div.innerHTML = `<span class="s-code">📍 ${item.code}</span> <span class="s-name" style="font-size:0.8rem">${item.name}</span>`;
        div.onclick = () => {
          loadRoomSchedule(item.code, item.name, item.source);
          input.value = `${item.name} (${item.code})`;
          finishSelection();
        };
      }
      list.appendChild(div);
    };

    const revealOtherSeries = () => {
      if (otherRevealed || otherMatchesCtx.length === 0) return;
      otherRevealed = true;

      const existingCue = list.querySelector('.search-series-cue');
      if (existingCue) existingCue.remove();

      const divider = document.createElement('div');
      divider.className = 'search-series-divider';
      divider.innerHTML = `<span>${otherSeriesCtx} starts here</span>`;
      list.appendChild(divider);

      otherMatchesCtx.slice(0, 15).forEach(appendSuggestionItem);
      list.scrollTop = Math.min(list.scrollHeight, list.scrollTop + 48);
    };

    list.addEventListener('scroll', () => {
      if (isListAtBottom()) atBottomScrollTime = Date.now();
    }, { passive: true });

    list.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length === 1) {
        touchStartY = e.touches[0].clientY;
        atBottomOnTouchStart = isListAtBottom();
      }
    }, { passive: true });

    list.addEventListener('touchmove', (e) => {
      if (otherRevealed || otherMatchesCtx.length === 0 || !atBottomOnTouchStart) return;
      if (e.touches && e.touches.length === 1) {
        const pullUp = touchStartY - e.touches[0].clientY;
        if (pullUp > 28) {
          revealOtherSeries();
        }
      }
    }, { passive: true });

    list.addEventListener('wheel', (e) => {
      if (otherRevealed || otherMatchesCtx.length === 0 || e.deltaY <= 0) return;
      if (!isListAtBottom()) return;
      const fitsAll = list.scrollHeight <= list.clientHeight + 4;
      if (fitsAll || (Date.now() - atBottomScrollTime) > 200) {
        revealOtherSeries();
      }
    }, { passive: true });

    input.addEventListener('input', (e) => {
      const val = e.target.value.toLowerCase().trim();
      list.innerHTML = '';
      list.scrollTop = 0;
      otherRevealed = false;
      atBottomScrollTime = 0;

      if (val.length < 1) {
        otherMatchesCtx = [];
        toggleOtherGroups(true);
        return;
      }
      toggleOtherGroups(false);

      activeSeriesCtx = getActiveSeries();
      otherSeriesCtx = activeSeriesCtx === '62' ? '128' : '62';
      const activeSem = String(state.currentSemester);

      const primaryMatches = buildSeriesMatches(activeSeriesCtx, val, activeSem);
      otherMatchesCtx = buildSeriesMatches(otherSeriesCtx, val, activeSem);

      if (primaryMatches.length === 0) {
        const emptyMsg = document.createElement('div');
        emptyMsg.style.cssText = 'padding:14px 15px; opacity:0.6; font-size:0.85rem;';
        emptyMsg.textContent = `No matches found in ${activeSeriesCtx} Series`;
        list.appendChild(emptyMsg);

        if (otherMatchesCtx.length > 0) {
          const cue = document.createElement('button');
          cue.type = 'button';
          cue.className = 'search-series-divider search-series-cue';
          cue.innerHTML = `<span>${otherSeriesCtx} • tap or swipe up</span>`;
          cue.onclick = (ev) => {
            ev.stopPropagation();
            revealOtherSeries();
          };
          list.appendChild(cue);
        }
      } else {
        primaryMatches.slice(0, 15).forEach(appendSuggestionItem);
        if (isListAtBottom()) atBottomScrollTime = Date.now();
      }
    });
  }
  function handleWheel(e) {
    if (state.currentView !== 'swipe') return;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      if (Math.abs(e.deltaX) < 20) return;
      if (state.wheelCooldown) return;
      state.wheelCooldown = true;
      setTimeout(() => { state.wheelCooldown = false; }, 800);
      if (e.deltaX > 0) {
        jumpToDay(state.currentDayIndex < state.totalDays - 1 ? state.currentDayIndex + 1 : 0);
      } else {
        jumpToDay(state.currentDayIndex > 0 ? state.currentDayIndex - 1 : state.totalDays - 1);
      }
    }
  }

  function loadTeacherSchedule(targetCode, teacherName, targetSeries) {
    const activeSeries = targetSeries || getActiveSeries();
    if (!state.searchReturnBatch) state.searchReturnBatch = state.currentBatch;
    state.searchSeries = activeSeries;

    if (dom.selectedBatchLabel) dom.selectedBatchLabel.textContent = `Teacher: ${targetCode}`;
    if (dom.floatingBatch) dom.floatingBatch.textContent = `PROF. ${targetCode}`;

    const slotMap = new Map();
    const recordTeacherSlot = (cls, batchList, semId) => {
      const seriesBatches = (batchList || []).filter(b => getBatchSeriesFor(semId, b) === activeSeries);
      if (seriesBatches.length === 0) return;
      const teachers = (cls.teacher || '').split(/[/,]/).map(t => t.trim());
      if (!teachers.includes(targetCode)) return;
      const key = `${cls.day}-${cls.start}-${cls.title}-${cls.code}`;
      if (!slotMap.has(key)) {
        slotMap.set(key, { ...cls, _sem: semId, batchNames: [...seriesBatches] });
      } else {
        const existing = slotMap.get(key);
        seriesBatches.forEach(b => {
          if (!existing.batchNames.includes(b)) existing.batchNames.push(b);
        });
      }
    };

    if (typeof scheduleMap !== 'undefined') {
      Object.keys(scheduleMap || {}).forEach(semId => {
        const semBatches = scheduleMap[semId];
        Object.keys(semBatches || {}).forEach(batchName => {
          semBatches[batchName].forEach(cls => recordTeacherSlot(cls, [batchName], semId));
        });
      });
    }
    if (typeof electivesConfig !== 'undefined' && electivesConfig) {
      Object.entries(electivesConfig).forEach(([semId, cfg]) => {
        Object.values(cfg.options || {}).forEach(opts => {
          opts.forEach(opt => {
            (opt.slots || []).forEach(slot => recordTeacherSlot(slot, slot.batches || [], semId));
          });
        });
      });
    }

    const aggregatedSchedule = Array.from(slotMap.values()).map(cls => {
      const fullName = getSubjectFullTitle(cls.title, cls.type) || cls.title;
      const uniqueBatches = cls.batchNames.sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      );
      return {
        ...cls,
        title: `${fullName} (${uniqueBatches.join(', ')})`
      };
    });
    state.currentSchedule = aggregatedSchedule;
    renderMobileView();
    renderDesktopView();
    jumpToDay(state.currentDayIndex);
  }
  // --- NEW: Force Check Function ---
  function forceUpdateCheck() {
    console.log("Checking for updates...");
    // We add ?t=Timestamp to force the browser to actually ask the network
    fetch(`./js/data.js?t=${Date.now()}`)
      .then(() => console.log("Check complete"))
      .catch(() => console.log("Check failed (offline)"));
  }
  // ==================== CUSTOM MODE FUNCTIONS ====================

  function toggleCustomMode() {
    state.isCustomMode = !state.isCustomMode;
    Storage.set('isCustomMode', state.isCustomMode.toString());

    const swipeBtn = document.getElementById('mode-toggle-swipe');
    const fab = document.getElementById('floating-add-btn');

    if (state.isCustomMode) {
      document.body.classList.add('custom-mode');
      if (swipeBtn) { swipeBtn.classList.add('custom-active'); swipeBtn.textContent = '✏️'; }
      if (fab && state.currentView === 'swipe') fab.style.display = 'flex';
      state.currentSchedule = CustomSchedule.ensureClone(state.currentSemester, state.currentBatch);
      showEditShiftHint();
      showToast('✏️ Custom Mode');
    } else {
      document.body.classList.remove('custom-mode');
      editShiftHintActive = false;
      if (editShiftHintTimer) { clearTimeout(editShiftHintTimer); editShiftHintTimer = null; }
      if (swipeBtn) { swipeBtn.classList.remove('custom-active'); swipeBtn.textContent = '📋'; }
      if (fab) fab.style.display = 'none';
      // Restore official schedule (core + selected electives)
      state.currentSchedule = getOfficialSchedule(state.currentSemester, state.currentBatch);
      showToast('📋 Official Mode');
    }

    renderMobileView();
    renderDesktopView();
    updateBatchLabels(state.currentBatch);
    setTimeout(() => {
      highlightActiveClass();
      jumpToDay(state.currentDayIndex);
    }, 50);
  }
  function showToast(message) {
    const toast = document.getElementById('mode-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 1500);
  }

  function takeScreenshot() {
    const isScreenshotMode = document.body.classList.contains('screenshot-mode');
    const tableEl = document.querySelector('.weekly-table');
    const containerEl = document.getElementById('compact-container');

    if (!isScreenshotMode) {
      // --- ENTER SCREENSHOT MODE ---
      
      // 1. Force reset all scroll positions BEFORE layout changes
      // This prevents Chrome/Safari from "anchoring" to the previous scroll position
      window.scrollTo(0, 0);
      if (containerEl) {
        containerEl.scrollLeft = 0;
        containerEl.scrollTop = 0;
      }

      // 2. Force meta viewport to reset any manual pinch-to-zoom
      const viewportMeta = document.querySelector('meta[name="viewport"]');
      if (viewportMeta) {
        viewportMeta.content = "width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no";
      }

      if (state.currentView === 'swipe') {
        setViewMode('table');
      }

      document.body.classList.add('screenshot-mode');
      showToast('Screenshot Mode');

      const applyScale = () => {
        if (!document.body.classList.contains('screenshot-mode')) return;
        const tbl = document.querySelector('.weekly-table');
        const container = document.getElementById('compact-container');
        if (!tbl) return;

        // Reset any prior transform so we measure true natural size
        tbl.style.transform = '';
        tbl.style.transformOrigin = '';
        
        if (container) {
          container.scrollLeft = 0;
          container.scrollTop = 0;
        }

        const vw = window.innerWidth;
        const vh = window.innerHeight;

        // scrollWidth/scrollHeight gives the full un-clipped size of the table
        const tw = tbl.scrollWidth;
        const th = tbl.scrollHeight;

        if (!tw || !th) return;

        // Scale so entire table fits in viewport with margins
        const scale = Math.min((vw - 20) / tw, (vh - 120) / th);

        // Center the scaled table within the viewport
        const scaledW = tw * scale;
        const scaledH = th * scale;
        const ox = (vw - scaledW) / 2;
        const oy = (vh - scaledH) / 2;

        tbl.style.transformOrigin = 'top left';
        tbl.style.transform = `translate(${ox}px, ${oy}px) scale(${scale})`;
      };

      // Wait for UI to hide, then scale
      setTimeout(applyScale, 100);

      // Re-scale on orientation/resize
      window._ssResizeHandler = () => {
        const tbl = document.querySelector('.weekly-table');
        if (tbl) { tbl.style.transform = ''; }
        setTimeout(applyScale, 80);
      };
      window.addEventListener('resize', window._ssResizeHandler);

    } else {
      // --- EXIT SCREENSHOT MODE ---
      document.body.classList.remove('screenshot-mode');

      const viewportMeta = document.querySelector('meta[name="viewport"]');
      if (viewportMeta) {
        // Restore original viewport
        viewportMeta.content = "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no";
      }

      if (tableEl) {
        tableEl.style.transform = '';
        tableEl.style.transformOrigin = '';
      }
      if (containerEl) {
        containerEl.style.overflow = '';
      }
      if (window._ssResizeHandler) {
        window.removeEventListener('resize', window._ssResizeHandler);
        delete window._ssResizeHandler;
      }
    }
  }

  // --- Inline Edit (Swipe View Cards) ---
  function openInlineEdit(card, cls, clsIndex) {
    if (card.querySelector('.edit-form')) return; // Already editing

    // Close any other open edit forms
    document.querySelectorAll('.class-card .edit-btn-cancel').forEach(btn => {
      if (btn.closest('.class-card') !== card) btn.click();
    });

    // Hide room popup if open
    const popup = document.getElementById('room-info-popup');
    if (popup) popup.style.display = 'none';

    // Save original HTML for cancel
    const originalHTML = card.innerHTML;
    const originalClassName = card.className;

    card.className = `class-card type-${cls.type}`;
    card.innerHTML = `
      <div class="edit-form">
        <div class="edit-form-row">
          <span class="edit-form-label">Subject</span>
          <input class="edit-form-input" id="edit-subject" value="${cls.title}">
        </div>
        <div class="edit-form-row">
          <span class="edit-form-label">Room</span>
          <input class="edit-form-input" id="edit-room" value="${cls.code}">
        </div>
        <div class="edit-form-row">
          <span class="edit-form-label">Teacher</span>
          <input class="edit-form-input" id="edit-teacher" value="${cls.teacher}">
        </div>
        <div class="edit-form-row">
          <span class="edit-form-label">Day</span>
          <div class="day-chips">
            ${['M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => `<button class="day-chip ${i + 1 === cls.day ? 'active' : ''}" data-day="${i + 1}">${d}</button>`).join('')}
          </div>
        </div>
        <div class="edit-form-row">
          <span class="edit-form-label">Time</span>
          <div class="time-picker-row">
            <select class="time-select" id="edit-start-time">
              ${[9, 10, 11, 12, 13, 14, 15, 16].map(h => `<option value="${h}" ${h === cls.start ? 'selected' : ''}>${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'PM' : 'AM'}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="edit-form-actions">
          <button class="edit-btn-delete" id="edit-delete-btn">🗑️ Delete</button>
          <button class="edit-btn-cancel" id="edit-cancel-btn">Cancel</button>
          <button class="edit-btn-save" id="edit-save-btn">Save</button>
        </div>
        <div id="edit-delete-confirm" style="display:none;"></div>
      </div>
    `;

    // Day chip clicks
    card.querySelectorAll('.day-chip').forEach(chip => {
      chip.onclick = (e) => {
        e.stopPropagation();
        card.querySelectorAll('.day-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
      };
    });

    // Stop propagation on all inputs
    card.querySelectorAll('input, select').forEach(el => {
      el.addEventListener('click', e => e.stopPropagation());
    });

    // Save
    card.querySelector('#edit-save-btn').onclick = (e) => {
      e.stopPropagation();
      const updated = {
        title: card.querySelector('#edit-subject').value.trim() || cls.title,
        code: card.querySelector('#edit-room').value.trim() || cls.code,
        teacher: card.querySelector('#edit-teacher').value.trim() || cls.teacher,
        start: parseInt(card.querySelector('#edit-start-time').value),
        duration: cls.duration,
        type: cls.type,
        day: parseInt(card.querySelector('.day-chip.active')?.dataset.day || cls.day)
      };
      state.currentSchedule = CustomSchedule.updateEntry(state.currentSemester, state.currentBatch, clsIndex, updated);
      renderMobileView();
      renderDesktopView();
      setTimeout(() => jumpToDay(state.currentDayIndex, false), 50);
    };

    // Cancel
    card.querySelector('#edit-cancel-btn').onclick = (e) => {
      e.stopPropagation();
      card.innerHTML = originalHTML;
      card.className = originalClassName;
    };

    // Delete
    card.querySelector('#edit-delete-btn').onclick = (e) => {
      e.stopPropagation();
      const confirmDiv = card.querySelector('#edit-delete-confirm');
      confirmDiv.style.display = 'block';
      confirmDiv.innerHTML = `
        <div class="delete-confirm">
          <span>Delete this class?</span>
          <button class="delete-confirm-yes" id="confirm-yes">Yes</button>
          <button class="delete-confirm-no" id="confirm-no">No</button>
        </div>
      `;
      confirmDiv.querySelector('#confirm-yes').onclick = (ev) => {
        ev.stopPropagation();
        state.currentSchedule = CustomSchedule.deleteEntry(state.currentSemester, state.currentBatch, clsIndex);
        renderMobileView();
        renderDesktopView();
        setTimeout(() => jumpToDay(state.currentDayIndex, false), 50);
      };
      confirmDiv.querySelector('#confirm-no').onclick = (ev) => {
        ev.stopPropagation();
        confirmDiv.style.display = 'none';
      };
    };
  }

  // --- Modal Edit (Table View) ---
  function openModalEdit(cls, clsIndex) {
    const modal = document.getElementById('add-class-modal');
    if (!modal) return;

    const form = modal.querySelector('.add-class-form h3');
    form.textContent = '✏️ Edit Class';

    // Hide Duration and Type fields for edit mode
    document.getElementById('add-duration-label').style.display = 'none';
    document.getElementById('add-duration-chips').style.display = 'none';
    document.getElementById('add-type-row').style.display = 'none';

    // Fill day chips
    const dayChips = document.getElementById('add-day-chips');
    dayChips.querySelectorAll('.day-chip').forEach(c => {
      c.classList.toggle('active', parseInt(c.dataset.day) === cls.day);
    });

    // Fill time
    document.getElementById('add-start-time').value = cls.start.toString();

    // Fill duration
    document.getElementById('add-duration-chips').querySelectorAll('.dur-chip').forEach(c => {
      c.classList.toggle('active', parseInt(c.dataset.dur) === cls.duration);
    });

    // Fill fields
    document.getElementById('add-subject').value = cls.title;
    document.getElementById('add-room').value = cls.code;
    document.getElementById('add-teacher').value = cls.teacher;

    // Fill type
    document.getElementById('add-type-chips').querySelectorAll('.type-chip').forEach(c => {
      c.classList.toggle('active', c.dataset.type === cls.type);
    });

    // Save (Update existing)
    const saveBtn = document.getElementById('add-class-save');
    saveBtn.textContent = 'Save Changes';
    saveBtn.onclick = () => {
      const day = parseInt(dayChips.querySelector('.day-chip.active')?.dataset.day);
      if (!day) return;

      const updated = {
        ...cls,
        day,
        start: parseInt(document.getElementById('add-start-time').value),
        title: document.getElementById('add-subject').value.trim(),
        code: document.getElementById('add-room').value.trim(),
        teacher: document.getElementById('add-teacher').value.trim()
      };

      state.currentSchedule = CustomSchedule.updateEntry(state.currentSemester, state.currentBatch, clsIndex, updated);
      closeAddClassModal();
      renderMobileView();
      renderDesktopView();
      setTimeout(() => { highlightActiveClass(); jumpToDay(day - 1); }, 50);
    };

    // Show delete button for Edit mode
    const deleteBtn = document.getElementById('add-class-delete');
    if (deleteBtn) {
      deleteBtn.style.display = 'inline-block';
      deleteBtn.onclick = () => {
        state.currentSchedule = CustomSchedule.deleteEntry(state.currentSemester, state.currentBatch, clsIndex);
        closeAddClassModal();
        renderMobileView();
        renderDesktopView();
        setTimeout(() => jumpToDay(state.currentDayIndex, false), 50);
      };
    }

    modal.classList.add('visible');
  }

  // --- Add Class Form ---
  function initAddClassForm() {
    const dayChips = document.getElementById('add-day-chips');
    const durChips = document.getElementById('add-duration-chips');
    const typeChips = document.getElementById('add-type-chips');
    const startSelect = document.getElementById('add-start-time');

    if (!dayChips) return;

    // Populate day chips
    const dayNames = ['M', 'T', 'W', 'T', 'F', 'S'];
    dayChips.innerHTML = dayNames.map((d, i) =>
      `<button class="day-chip" data-day="${i + 1}">${d}</button>`
    ).join('');
    dayChips.querySelectorAll('.day-chip').forEach(c => {
      c.onclick = () => {
        dayChips.querySelectorAll('.day-chip').forEach(x => x.classList.remove('active'));
        c.classList.add('active');
      };
    });

    // Populate time select
    startSelect.innerHTML = [9, 10, 11, 12, 13, 14, 15, 16].map(h =>
      `<option value="${h}">${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'PM' : 'AM'}</option>`
    ).join('');

    // Duration chips
    durChips.innerHTML = [1, 2, 3].map(d =>
      `<button class="dur-chip ${d === 1 ? 'active' : ''}" data-dur="${d}">${d}h</button>`
    ).join('');
    durChips.querySelectorAll('.dur-chip').forEach(c => {
      c.onclick = () => {
        durChips.querySelectorAll('.dur-chip').forEach(x => x.classList.remove('active'));
        c.classList.add('active');
      };
    });

    // Type chips
    typeChips.innerHTML = ['lec', 'tut', 'lab'].map(t =>
      `<button class="type-chip ${t === 'lec' ? 'active' : ''}" data-type="${t}">${t.toUpperCase()}</button>`
    ).join('');
    typeChips.querySelectorAll('.type-chip').forEach(c => {
      c.onclick = () => {
        typeChips.querySelectorAll('.type-chip').forEach(x => x.classList.remove('active'));
        c.classList.add('active');
      };
    });

    // Cancel
    document.getElementById('add-class-cancel').onclick = closeAddClassModal;

    // Save (default: add new)
    document.getElementById('add-class-save').onclick = () => {
      const day = parseInt(dayChips.querySelector('.day-chip.active')?.dataset.day);
      if (!day) { showToast('⚠️ Select a day'); return; }

      const entry = {
        day,
        start: parseInt(startSelect.value),
        duration: parseInt(durChips.querySelector('.dur-chip.active')?.dataset.dur || 1),
        title: document.getElementById('add-subject').value.trim() || 'New Class',
        code: document.getElementById('add-room').value.trim() || 'TBA',
        teacher: document.getElementById('add-teacher').value.trim() || 'TBA',
        type: typeChips.querySelector('.type-chip.active')?.dataset.type || 'lec'
      };

      state.currentSchedule = CustomSchedule.addEntry(state.currentSemester, state.currentBatch, entry);
      closeAddClassModal();
      renderMobileView();
      renderDesktopView();
      setTimeout(() => { highlightActiveClass(); jumpToDay(day - 1); }, 50);
    };

    // Close on backdrop click
    document.getElementById('add-class-modal').addEventListener('click', (e) => {
      if (e.target.id === 'add-class-modal') closeAddClassModal();
    });
  }

  function openAddClassForm(prefilledDay) {
    const modal = document.getElementById('add-class-modal');
    if (!modal) return;

    // Reset form
    const form = modal.querySelector('.add-class-form h3');
    form.textContent = '➕ Add New Class';
    document.getElementById('add-subject').value = '';
    document.getElementById('add-room').value = '';
    document.getElementById('add-teacher').value = '';
    document.getElementById('add-start-time').value = '9';

    // Ensure Duration and Type rows are visible (might be hidden by edit mode)
    document.getElementById('add-duration-label').style.display = 'inline';
    document.getElementById('add-duration-chips').style.display = 'flex';
    document.getElementById('add-type-row').style.display = 'flex';

    // Reset chips
    document.getElementById('add-duration-chips').querySelectorAll('.dur-chip').forEach((c, i) => c.classList.toggle('active', i === 0));
    document.getElementById('add-type-chips').querySelectorAll('.type-chip').forEach((c, i) => c.classList.toggle('active', i === 0));

    // Pre-select day
    document.getElementById('add-day-chips').querySelectorAll('.day-chip').forEach(c => {
      c.classList.toggle('active', parseInt(c.dataset.day) === prefilledDay);
    });

    // Hide delete button for Add mode
    const deleteBtn = document.getElementById('add-class-delete');
    if (deleteBtn) deleteBtn.style.display = 'none';

    // Reset save button and RE-BIND Add Entry logic
    const saveBtn = document.getElementById('add-class-save');
    saveBtn.textContent = 'Add Class';
    saveBtn.onclick = () => {
      const dayChips = document.getElementById('add-day-chips');
      const startSelect = document.getElementById('add-start-time');
      const durChips = document.getElementById('add-duration-chips');
      const typeChips = document.getElementById('add-type-chips');

      const day = parseInt(dayChips.querySelector('.day-chip.active')?.dataset.day);
      if (!day) { showToast('❌ Select a day'); return; }

      const entry = {
        day,
        start: parseInt(startSelect.value),
        duration: parseInt(durChips.querySelector('.dur-chip.active')?.dataset.dur || 1),
        title: document.getElementById('add-subject').value.trim() || 'New Class',
        code: document.getElementById('add-room').value.trim() || 'TBA',
        teacher: document.getElementById('add-teacher').value.trim() || 'TBA',
        type: typeChips.querySelector('.type-chip.active')?.dataset.type || 'lec'
      };

      state.currentSchedule = CustomSchedule.addEntry(state.currentSemester, state.currentBatch, entry);
      closeAddClassModal();
      renderMobileView();
      renderDesktopView();
      setTimeout(() => { highlightActiveClass(); jumpToDay(day - 1); }, 50);
    };

    modal.classList.add('visible');
  }

  function closeAddClassModal() {
    const modal = document.getElementById('add-class-modal');
    if (modal) modal.classList.remove('visible');
    // Hide autocomplete dropdowns just in case
    document.querySelectorAll('.autocomplete-suggestions').forEach(el => el.style.display = 'none');
  }

  // --- Autocomplete Engine ---
  function setupAutocomplete() {
    const attachAutocomplete = (inputId, suggId, getSuggestions) => {
      const input = document.getElementById(inputId);
      const suggBox = document.getElementById(suggId);
      if (!input || !suggBox) return;

      let activeIndex = -1;

      const renderSuggestions = (suggestions) => {
        if (!suggestions || suggestions.length === 0) {
          suggBox.style.display = 'none';
          return;
        }
        suggBox.innerHTML = suggestions.map((s, i) => `<div class="autocomplete-item" data-index="${i}">${s}</div>`).join('');
        suggBox.style.display = 'block';

        suggBox.querySelectorAll('.autocomplete-item').forEach(item => {
          item.onmousedown = (e) => {
            e.preventDefault(); // Prevent blur
            input.value = item.textContent;
            suggBox.style.display = 'none';
          };
        });
      };

      input.addEventListener('input', () => {
        activeIndex = -1;
        const val = input.value.trim().toLowerCase();
        if (!val) { suggBox.style.display = 'none'; return; }

        const matches = getSuggestions(val);
        renderSuggestions(matches);
      });

      input.addEventListener('blur', () => {
        // Delay to allow click on suggestion
        setTimeout(() => suggBox.style.display = 'none', 150);
      });

      input.addEventListener('focus', () => {
        const val = input.value.trim().toLowerCase();
        if (val) {
          const matches = getSuggestions(val);
          renderSuggestions(matches);
        }
      });
    };

    // 1. Subject Autocomplete
    attachAutocomplete('add-subject', 'add-subject-suggestions', (query) => {
      // Extract unique subjects from official scheduleMap
      const uniqueSubjects = new Set();
      if (typeof scheduleMap !== 'undefined') {
        Object.values(scheduleMap).forEach(batches => {
          Object.values(batches).forEach(schedule => {
            schedule.forEach(cls => uniqueSubjects.add(cls.title));
          });
        });
      }
      return Array.from(uniqueSubjects)
        .filter(s => s.toLowerCase().includes(query))
        .slice(0, 5); // Max 5 suggestions
    });

    // 2. Room Autocomplete
    attachAutocomplete('add-room', 'add-room-suggestions', (query) => {
      const uniqueRooms = new Set();
      // From scheduleMap
      if (typeof scheduleMap !== 'undefined') {
        Object.values(scheduleMap).forEach(batches => {
          Object.values(batches).forEach(schedule => {
            schedule.forEach(cls => {
              if (cls.code && cls.code !== 'TBA') uniqueRooms.add(cls.code);
            });
          });
        });
      }
      // From ROOM_LOCATIONS
      if (typeof ROOM_LOCATIONS !== 'undefined') {
        Object.keys(ROOM_LOCATIONS).forEach(r => uniqueRooms.add(r));
      }

      return Array.from(uniqueRooms)
        .filter(r => r.toLowerCase().includes(query))
        .slice(0, 5); // Max 5
    });

    // 3. Teacher Autocomplete (Max 2 suggestions matching name or code)
    attachAutocomplete('add-teacher', 'add-teacher-suggestions', (query) => {
      const matches = [];
      const addTeachersFrom = (dict) => {
        if (!dict) return;
        for (const [code, name] of Object.entries(dict)) {
          const codeMatch = code.toLowerCase().includes(query);
          const nameMatch = name.toLowerCase().includes(query);
          if (codeMatch || nameMatch) {
            matches.push(`${name} (${code})`);
          }
        }
      };

      if (typeof facultyNames !== 'undefined') addTeachersFrom(facultyNames);
      if (typeof facultyNames128 !== 'undefined') addTeachersFrom(facultyNames128);

      // Deduplicate and limit to 2
      return [...new Set(matches)].slice(0, 2);
    });
  }

  // ==================== ELECTIVE PICKER MODAL ====================
  let electiveDraft = {};
  let electiveDraftBatch = '';

  function maybePromptElectives(sem, batch) {
    const cats = getBatchElectiveCategories(sem, batch);
    const hasRequired = cats.some(c => !c.optional);
    if (!hasRequired) return;
    const done = Storage.get(`electivesSetupDone_${sem}`, 'false') === 'true';
    if (done) return;
    // Also skip auto-prompt if electives are already saved for any batch in this semester
    if (typeof Storage.hasAnyPrefix === 'function' && Storage.hasAnyPrefix(`selectedElectives_${sem}_`)) {
      Storage.set(`electivesSetupDone_${sem}`, 'true');
      return;
    }
    openElectiveModal();
  }

  function initElectiveModal() {
    const modal = document.getElementById('elective-modal');
    if (!modal) return;

    // Prevent horizontal elective swipes from moving the background day carousel
    ['touchstart', 'touchmove', 'touchend', 'wheel'].forEach(evtName => {
      modal.addEventListener(evtName, (e) => e.stopPropagation(), { passive: true });
    });

    const closeBtn = document.getElementById('elective-close-btn');
    const skipBtn = document.getElementById('elective-skip-btn');
    const saveBtn = document.getElementById('elective-save-btn');
    const batchSelect = document.getElementById('elective-batch-select');
    const reminderClose = document.getElementById('elective-reminder-close');

    if (reminderClose) {
      reminderClose.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        state.reminderDismissedFor = `${state.currentSemester}_${state.currentBatch}`;
        updateElectiveReminderPill();
      });
    }

    const markDoneAndClose = () => {
      Storage.set(`electivesSetupDone_${state.currentSemester}`, 'true');
      closeElectiveModal();
    };

    if (closeBtn) closeBtn.onclick = markDoneAndClose;
    if (skipBtn) skipBtn.onclick = markDoneAndClose;
    if (saveBtn) saveBtn.onclick = saveElectiveSelection;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) markDoneAndClose();
    });

    if (batchSelect) {
      batchSelect.addEventListener('change', (e) => {
        electiveDraftBatch = e.target.value;
        electiveDraft = { ...getSelectedElectives(state.currentSemester, electiveDraftBatch) };
        renderElectiveModalRows(state.currentSemester, electiveDraftBatch);
      });
    }
  }

  function updateElectiveSaveButton() {
    const saveBtn = document.getElementById('elective-save-btn');
    if (!saveBtn) return;
    const count = Object.values(electiveDraft).filter(Boolean).length;
    saveBtn.textContent = count > 0 ? `Save (${count} selected)` : 'Save & Apply';
  }

  function renderElectiveModalRows(sem, batch) {
    const container = document.getElementById('elective-rows-container');
    if (!container) return;
    container.innerHTML = '';

    if (typeof electivesConfig === 'undefined' || !electivesConfig || !electivesConfig[sem]) {
      container.innerHTML = '<div class="elective-empty-msg">No electives configured for this semester.</div>';
      updateElectiveSaveButton();
      return;
    }

    const cfg = electivesConfig[sem];
    const cats = cfg.categories || [];
    const dayShort = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    cats.forEach(cat => {
      const opts = ((cfg.options && cfg.options[cat.id]) || []).filter(o => (o.batches || []).includes(batch));

      const block = document.createElement('div');
      block.className = 'elective-row-block';

      const header = document.createElement('div');
      header.className = 'elective-row-header';
      header.innerHTML = `
        <span class="elective-row-title">${cat.label}</span>
        ${opts.length > 2 ? '<span class="elective-swipe-hint">Swipe →</span>' : ''}
      `;
      block.appendChild(header);

      if (opts.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'elective-empty-msg';
        empty.textContent = `No ${cat.id.toUpperCase()} options scheduled for batch ${batch}.`;
        block.appendChild(empty);
        container.appendChild(block);
        return;
      }

      const carousel = document.createElement('div');
      carousel.className = 'elective-carousel';

      opts.forEach(opt => {
        const batchSlots = (opt.slots || []).filter(sl => (sl.batches || []).includes(batch));
        const teachers = [...new Set(batchSlots.flatMap(sl => (sl.teacher || '').split(/[\/,]+/).map(t => t.trim()).filter(Boolean)))];
        const hasLab = batchSlots.some(sl => sl.type === 'lab');
        const daysLabel = [...new Set(batchSlots.map(sl => dayShort[sl.day]).filter(Boolean))].join(', ');
        const isSelected = electiveDraft[cat.id] === opt.code;

        const card = document.createElement('button');
        card.type = 'button';
        card.className = `elective-card${isSelected ? ' selected' : ''}`;
        card.dataset.category = cat.id;
        card.dataset.code = opt.code;
        card.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
        const cardTitle = truncateWords(opt.title, 3);
        const daysShort = daysLabel ? ` (${daysLabel})` : '';
        card.title = opt.title;
        card.innerHTML = `
          <div class="elective-card-top">
            <span class="elective-code-pill">${opt.code}</span>
            <span class="elective-check">✓</span>
          </div>
          <div class="elective-card-title">${cardTitle}</div>
          <div class="elective-card-meta">${teachers.slice(0, 2).join(', ') || 'TBA'} • ${batchSlots.length} slot${batchSlots.length === 1 ? '' : 's'}${hasLab ? '+Lab' : ''}${daysShort}</div>
        `;

        card.onclick = () => {
          if (electiveDraft[cat.id] === opt.code) {
            delete electiveDraft[cat.id];
          } else {
            electiveDraft[cat.id] = opt.code;
          }
          carousel.querySelectorAll('.elective-card').forEach(c => {
            const active = c.dataset.code === electiveDraft[cat.id];
            c.classList.toggle('selected', active);
            c.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
          updateElectiveSaveButton();
        };

        carousel.appendChild(card);
      });

      block.appendChild(carousel);
      container.appendChild(block);
    });

    updateElectiveSaveButton();
  }

  function openElectiveModal() {
    const modal = document.getElementById('elective-modal');
    if (!modal) return;
    if (typeof electivesConfig === 'undefined' || !electivesConfig || !electivesConfig[state.currentSemester]) return;

    // Close filter panel if open so modal sits cleanly above
    if (dom.filterPanel && dom.filterPanel.classList.contains('expanded')) {
      toggleFilterPanel();
    }

    const titleEl = document.getElementById('elective-modal-title');
    if (titleEl) titleEl.textContent = `Semester ${state.currentSemester} Electives`;

    electiveDraftBatch = state.currentBatch;
    electiveDraft = { ...getSelectedElectives(state.currentSemester, electiveDraftBatch) };

    const batchSelect = document.getElementById('elective-batch-select');
    if (batchSelect && scheduleMap && scheduleMap[state.currentSemester]) {
      const semBatches = Object.keys(scheduleMap[state.currentSemester]).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      );
      batchSelect.innerHTML = semBatches.map(b =>
        `<option value="${b}" ${b === electiveDraftBatch ? 'selected' : ''}>${b}</option>`
      ).join('');
    }

    renderElectiveModalRows(state.currentSemester, electiveDraftBatch);
    modal.classList.remove('hidden-modal');
    modal.setAttribute('aria-hidden', 'false');
    updateElectiveReminderPill();
  }

  function closeElectiveModal() {
    const modal = document.getElementById('elective-modal');
    if (!modal) return;
    modal.classList.add('hidden-modal');
    modal.setAttribute('aria-hidden', 'true');
    updateElectiveReminderPill();
  }

  function saveElectiveSelection() {
    const targetBatch = electiveDraftBatch || state.currentBatch;
    saveSelectedElectives(state.currentSemester, targetBatch, electiveDraft);
    Storage.set(`electivesSetupDone_${state.currentSemester}`, 'true');
    closeElectiveModal();
    selectBatch(targetBatch);
    const count = Object.values(electiveDraft).filter(Boolean).length;
    showToast(count > 0 ? `✅ Saved ${count} elective${count === 1 ? '' : 's'} for ${targetBatch}` : `📋 Showing core subjects for ${targetBatch}`);
  }

  // ==================== SHIFT FINDER MODE ====================
  function getAllElectiveSlots(sem) {
    const out = [];
    if (typeof electivesConfig === 'undefined' || !electivesConfig || !electivesConfig[sem]) return out;
    Object.entries(electivesConfig[sem].options || {}).forEach(([catId, opts]) => {
      opts.forEach(opt => {
        (opt.slots || []).forEach(sl => {
          out.push({ ...sl, catId, optCode: opt.code });
        });
      });
    });
    return out;
  }

  function evaluateShiftSlot(shiftCtx, day, startHour) {
    const dur = shiftCtx.cls.duration || 1;
    const sem = state.currentSemester;
    const semData = (typeof scheduleMap !== 'undefined' && scheduleMap && scheduleMap[sem]) || {};
    const allElecSlots = getAllElectiveSlots(sem);
    const isCurrent = day === shiftCtx.cls.day && startHour === shiftCtx.cls.start;

    const busyBatches = [];
    const elecClashNames = new Set();
    const occupiedRooms = new Set();
    let teacherConflict = null;

    for (let h = startHour; h < startHour + dur; h++) {
      // Check core schedule across ALL batches for teacher & room occupancy, and target batches for batch clashes
      Object.entries(semData).forEach(([bName, classes]) => {
        classes.forEach(c => {
          if (c.day !== day || h < c.start || h >= c.start + c.duration) return;
          if (c.code) c.code.split(',').forEach(r => occupiedRooms.add(r.trim()));
          if (shiftCtx.batches.includes(bName) && !busyBatches.includes(bName)) {
            busyBatches.push(bName);
          }
          if (!teacherConflict && shiftCtx.teachers.length > 0) {
            const cTeachers = (c.teacher || '').split(/[\/,]+/).map(t => t.trim());
            if (cTeachers.some(t => shiftCtx.teachers.includes(t))) {
              teacherConflict = `${c.title} (${c.code})`;
            }
          }
        });
      });

      // Check elective schedule for teacher & room occupancy, plus other-elective overlaps
      allElecSlots.forEach(sl => {
        if (sl.day !== day || h < sl.start || h >= sl.start + sl.duration) return;
        if (sl.code) sl.code.split(',').forEach(r => occupiedRooms.add(r.trim()));
        const isSameCourse = shiftCtx.cls.electiveCode && sl.optCode === shiftCtx.cls.electiveCode && sl.day === shiftCtx.cls.day && sl.start === shiftCtx.cls.start;
        // Students only pick 1 course per category (e.g. 1 DE-1, 1 HSS-1, 1 Minor),
        // so another elective in the SAME category never clashes with students in this elective.
        const isSameCategory = shiftCtx.cls.electiveCategory && sl.catId === shiftCtx.cls.electiveCategory;
        if (!teacherConflict && shiftCtx.teachers.length > 0 && !isSameCourse) {
          const sTeachers = (sl.teacher || '').split(/[\/,]+/).map(t => t.trim());
          if (sTeachers.some(t => shiftCtx.teachers.includes(t))) {
            teacherConflict = `${sl.title} (${sl.code})`;
          }
        }
        if (!isSameCourse && !isSameCategory && (sl.batches || []).some(b => shiftCtx.batches.includes(b))) {
          elecClashNames.add(`${sl.catId.toUpperCase().replace('1', '-1')} ${sl.title}`);
        }
      });
    }

    busyBatches.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    const hasHardElecClash = shiftCtx.batches.length > 3 && elecClashNames.size > 0;
    const batchFree = busyBatches.length === 0 && !hasHardElecClash;
    const teacherFree = !teacherConflict;
    const freeRooms = SHIFT_BIG_ROOMS.filter(r => !occupiedRooms.has(r));

    const lunchHour = getLunchHour(state.currentSemester, shiftCtx.batches[0] || state.currentBatch);
    const isLunch = startHour <= lunchHour && lunchHour < startHour + dur;
    const isSatOff = day === 6 && (startHour + dur) > 13;

    let status = 'busy';
    if (isCurrent) status = 'current';
    else if (isLunch) status = 'lunch';
    else if (isSatOff) status = 'off';
    else if (batchFree && teacherFree) status = 'free';
    else if (batchFree || teacherFree) status = 'partial';

    return {
      day,
      start: startHour,
      duration: dur,
      status,
      batchFree,
      teacherFree,
      hasHardElecClash,
      busyBatches,
      teacherConflict,
      elecClashCount: elecClashNames.size,
      elecClashNames: [...elecClashNames],
      freeRooms,
      isLunch,
      isSatOff
    };
  }

  function updateShiftBatchArrow() {
    const scrollEl = document.getElementById('shift-batch-scroll');
    const arrowEl = document.getElementById('shift-batch-arrow');
    if (!scrollEl || !arrowEl) return;
    const atEnd = (scrollEl.scrollLeft + scrollEl.clientWidth) >= (scrollEl.scrollWidth - 4);
    arrowEl.classList.toggle('hidden', atEnd);
  }

  function updateShiftBannerTitle() {
    const shiftCtx = state.shiftMode;
    const titleEl = document.getElementById('shift-banner-title');
    if (!shiftCtx || !titleEl) return;
    const displayTitle = getSubjectFullTitle(shiftCtx.cls.title, shiftCtx.cls.type) || shiftCtx.cls.title;
    const total = shiftCtx.allBatches.length;
    const active = shiftCtx.batches.length;
    const countLabel = active < total
      ? `${active}/${total} batches`
      : `${total} batch${total === 1 ? '' : 'es'}`;
    titleEl.textContent = `✦ Shift: ${displayTitle} (${countLabel} • ${getTeacherDisplayName(shiftCtx.cls.teacher, state.currentSemester, shiftCtx.batches[0] || state.currentBatch)})`;
  }

  function updateShiftBatchStripUI() {
    const strip = document.getElementById('shift-batch-strip');
    const scrollEl = document.getElementById('shift-batch-scroll');
    const shiftCtx = state.shiftMode;
    const shouldShow = !!(shiftCtx && shiftCtx.allBatches && shiftCtx.allBatches.length > 3);

    document.body.classList.toggle('shift-batch-strip-active', shouldShow);
    if (!strip || !scrollEl) return;

    if (!shouldShow) {
      strip.classList.add('hidden');
      strip.classList.remove('table-mode');
      return;
    }

    strip.classList.remove('hidden');
    strip.classList.toggle('table-mode', state.currentView === 'table');

    const prevScrollLeft = scrollEl.scrollLeft;
    scrollEl.innerHTML = '';

    shiftCtx.allBatches.forEach(bName => {
      const isSelected = shiftCtx.batches.includes(bName);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `shift-batch-chip${isSelected ? '' : ' excluded'}`;
      chip.textContent = bName;
      chip.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      chip.onclick = (e) => {
        e.stopPropagation();
        toggleShiftBatch(bName);
      };
      scrollEl.appendChild(chip);
    });

    if (!scrollEl.dataset.arrowBound) {
      scrollEl.addEventListener('scroll', updateShiftBatchArrow, { passive: true });
      scrollEl.dataset.arrowBound = 'true';
    }

    scrollEl.scrollLeft = prevScrollLeft;
    setTimeout(updateShiftBatchArrow, 30);
  }

  function toggleShiftBatch(batchName) {
    const shiftCtx = state.shiftMode;
    if (!shiftCtx) return;

    const idx = shiftCtx.batches.indexOf(batchName);
    if (idx >= 0) {
      if (shiftCtx.batches.length <= 1) {
        showToast('Keep at least 1 batch selected');
        return;
      }
      shiftCtx.batches.splice(idx, 1);
    } else {
      shiftCtx.batches.push(batchName);
      shiftCtx.batches.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    }

    const tableContainer = document.getElementById('compact-container');
    const savedTableX = tableContainer ? tableContainer.scrollLeft : 0;
    const savedTableY = tableContainer ? tableContainer.scrollTop : 0;

    updateShiftBannerTitle();
    updateShiftBatchStripUI();
    renderMobileView();
    renderDesktopView();

    if (tableContainer) {
      tableContainer.scrollLeft = savedTableX;
      tableContainer.scrollTop = savedTableY;
    }
    setTimeout(() => jumpToDay(state.currentDayIndex, false), 10);
  }

  function enterShiftMode(cls) {
    const shared = findSharedBatches(cls, true);
    const allBatches = [state.currentBatch, ...shared]
      .filter((v, i, a) => a.indexOf(v) === i)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    const batches = [...allBatches];
    const teachers = (cls.teacher || '').split(/[\/,]+/).map(t => t.trim()).filter(t => t && t !== 'TBA');

    state.shiftMode = { cls, allBatches, batches, teachers };

    const banner = document.getElementById('shift-mode-banner');
    if (banner) banner.classList.remove('hidden');
    updateShiftBannerTitle();
    updateShiftBatchStripUI();

    updateElectiveReminderPill();
    renderMobileView();
    renderDesktopView();
    setTimeout(() => jumpToDay(state.currentDayIndex, false), 20);
  }

  function exitShiftMode() {
    if (!state.shiftMode) return;
    state.shiftMode = null;
    const banner = document.getElementById('shift-mode-banner');
    if (banner) banner.classList.add('hidden');
    updateShiftBatchStripUI();
    updateElectiveReminderPill();
    renderMobileView();
    renderDesktopView();
    setTimeout(() => {
      highlightActiveClass();
      jumpToDay(state.currentDayIndex, false);
    }, 20);
  }

  function renderShiftDayCards(dayView, day) {
    const shiftCtx = state.shiftMode;
    const dur = shiftCtx.cls.duration || 1;
    const maxStart = 17 - dur;
    const minStart = (shiftCtx.cls.start < 9) ? 8 : 9;
    const slots = [];
    for (let h = minStart; h <= maxStart; h++) {
      slots.push(evaluateShiftSlot(shiftCtx, day, h));
    }

    const visible = slots.filter(s => s.status !== 'busy' && s.status !== 'lunch' && s.status !== 'off');
    // Put Batch+Teacher Free first, then Current, then Partial (dimmed red)
    const order = { free: 0, current: 1, partial: 2 };
    visible.sort((a, b) => (order[a.status] - order[b.status]) || (a.start - b.start));

    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'break-card';
      empty.innerHTML = `<div class="break-header">No working shift slots on ${state.dayNames[day]}</div>`;
      dayView.appendChild(empty);
      return;
    }

    visible.forEach(slot => {
      const card = document.createElement('div');
      const isWarnFree = slot.status === 'free' && slot.elecClashCount > 0;
      card.className = `shift-card shift-card-${slot.status}${isWarnFree ? ' shift-card-warn' : ''}`;

      const timeRange = formatTimeRange(slot.start, slot.duration);
      const lunchTag = slot.isLunch ? '<span class="info-badge">LUNCH</span>' : '';
      const warnCornerHtml = (slot.status === 'free' && slot.elecClashCount > 0)
        ? `<span class="shift-warn-badge" title="Some students may have an elective">⚠</span>`
        : '';

      let statusLabel = '';
      let detail = '';
      if (slot.status === 'current') {
        statusLabel = 'Current Slot';
        detail = `Currently in ${shiftCtx.cls.code}`;
      } else if (slot.status === 'free') {
        statusLabel = 'Batch + Teacher Free';
        if (slot.elecClashCount > 0) {
          const shown = slot.elecClashNames.slice(0, 2).join(', ');
          const extra = slot.elecClashNames.length > 2 ? ` +${slot.elecClashNames.length - 2} more` : '';
          detail = `Some students may have an elective: <span class="shift-warn-list">${shown}${extra}</span>`;
        } else {
          detail = 'Zero core & elective clashes';
        }
      } else {
        if (slot.batchFree && !slot.teacherFree) {
          statusLabel = 'Only Batch Free';
          detail = `Teacher busy: ${slot.teacherConflict}`;
        } else if (slot.busyBatches.length === 0 && slot.hasHardElecClash) {
          statusLabel = 'Elective Clash';
          const shown = slot.elecClashNames.slice(0, 2).join(', ');
          const extra = slot.elecClashNames.length > 2 ? ` +${slot.elecClashNames.length - 2} more` : '';
          detail = `Teacher free, but ${shiftCtx.batches.length} batches have overlapping electives: ${shown}${extra}`;
        } else {
          statusLabel = 'Only Teacher Free';
          const rangeText = formatBatchRanges(slot.busyBatches);
          detail = `Batch busy (${slot.busyBatches.length}/${shiftCtx.batches.length}): ${rangeText}`;
        }
      }

      const roomsHtml = slot.status === 'free'
        ? `<div class="shift-rooms-line">🏛 ${slot.freeRooms.length > 0 ? slot.freeRooms.slice(0, 10).join(', ') + (slot.freeRooms.length > 10 ? ` +${slot.freeRooms.length - 10} more` : '') : 'No free rooms listed'}</div>`
        : '';

      card.innerHTML = `
        ${warnCornerHtml}
        <div class="time-slot">${timeRange}</div>
        <div class="shift-status-line">
          <span class="shift-status-label">${statusLabel}</span>
          ${lunchTag}
        </div>
        <div class="shift-detail-text">${detail}</div>
        ${roomsHtml}
      `;
      card.onclick = () => openShiftSlotModal(slot);
      dayView.appendChild(card);
    });
  }

  function renderShiftDesktopTable(tbody, hours) {
    const shiftCtx = state.shiftMode;
    for (let day = 1; day <= 6; day++) {
      const row = document.createElement('tr');
      row.setAttribute('data-day', day);

      const dayLabel = document.createElement('td');
      dayLabel.textContent = state.dayNames[day].substring(0, 3);
      dayLabel.className = 'day-col-header';
      row.appendChild(dayLabel);

      hours.forEach(hour => {
        const cell = document.createElement('td');
        if (hour + (shiftCtx.cls.duration || 1) > 17) {
          cell.className = 'cell-shift-busy';
          row.appendChild(cell);
          return;
        }
        const slot = evaluateShiftSlot(shiftCtx, day, hour);
        const isWarnFree = slot.status === 'free' && slot.elecClashCount > 0;
        cell.className = `cell-shift-${slot.status}${isWarnFree ? ' cell-shift-warn' : ''}`;
        if (slot.status === 'free') {
          cell.style.cursor = 'pointer';
          cell.innerHTML = `<span class="shift-cell-tag">Batch+Teacher</span><span class="shift-cell-sub">${slot.freeRooms.length} room${slot.freeRooms.length === 1 ? '' : 's'}${slot.elecClashCount ? ' • <span class="shift-warn-icon">⚠</span>' : ''}</span>`;
          cell.onclick = () => openShiftSlotModal(slot);
        } else if (slot.status === 'partial') {
          cell.style.cursor = 'pointer';
          if (slot.batchFree) {
            cell.innerHTML = `<span class="shift-cell-tag">Batch only</span><span class="shift-cell-sub">T busy</span>`;
          } else if (slot.busyBatches.length === 0 && slot.hasHardElecClash) {
            cell.innerHTML = `<span class="shift-cell-tag">Elective clash</span><span class="shift-cell-sub">${slot.elecClashCount} elec</span>`;
          } else {
            cell.innerHTML = `<span class="shift-cell-tag">Teacher only</span><span class="shift-cell-sub">${slot.busyBatches.length} busy</span>`;
          }
          cell.onclick = () => openShiftSlotModal(slot);
        } else if (slot.status === 'current') {
          cell.innerHTML = `<span class="shift-cell-tag">CURRENT</span>`;
        } else if (slot.status === 'lunch') {
          cell.className = 'cell-break';
          cell.innerHTML = `<span class="shift-cell-sub">LUNCH</span>`;
        } else if (slot.status === 'off') {
          cell.className = 'cell-shift-busy';
          cell.innerHTML = `<span class="shift-cell-sub">OFF</span>`;
        } else {
          cell.innerHTML = `<span class="shift-cell-sub">—</span>`;
        }
        row.appendChild(cell);
      });
      tbody.appendChild(row);
    }
  }

  function openShiftSlotModal(slot) {
    const modal = document.getElementById('details-modal');
    if (!modal || !state.shiftMode) return;

    resetModalFields();
    const modalContent = modal.querySelector('.modal-content');
    modalContent.querySelectorAll('.modal-edit-btn, .modal-add-btn, .modal-edit-container, .modal-shift-actions').forEach(el => el.remove());

    const statusText = slot.status === 'free'
      ? 'Batch + Teacher Free'
      : slot.status === 'current'
        ? 'Current Class Slot'
        : slot.batchFree
          ? 'Only Batch Free (Teacher busy)'
          : (slot.busyBatches.length === 0 && slot.hasHardElecClash)
            ? 'Elective Clash (Teacher Free)'
            : 'Only Teacher Free (Batch busy)';

    document.getElementById('modal-subject').textContent = statusText;
    document.getElementById('modal-time').textContent = `${state.dayNames[slot.day]} • ${formatTimeRange(slot.start, slot.duration)}${slot.isLunch ? ' (Lunch)' : ''}`;
    document.getElementById('modal-type').textContent = slot.status === 'free' ? 'Available' : 'Conflict';
    document.getElementById('modal-teacher').textContent = slot.teacherFree ? `${getTeacherDisplayName(state.shiftMode.cls.teacher, state.currentSemester, state.shiftMode.batches[0] || state.currentBatch)} (Free)` : `Busy: ${slot.teacherConflict}`;
    document.getElementById('modal-batch').textContent = slot.batchFree
      ? `All ${state.shiftMode.batches.length} Free`
      : (slot.busyBatches.length === 0 && slot.hasHardElecClash)
        ? `Elective clash across ${state.shiftMode.batches.length} batches`
        : `Busy (${slot.busyBatches.length}): ${formatBatchRanges(slot.busyBatches)}`;
    document.getElementById('modal-room').textContent = slot.freeRooms.length > 0 ? slot.freeRooms.join(', ') : 'None free';

    if (slot.elecClashCount > 0) {
      const note = document.createElement('div');
      note.className = 'modal-shift-actions';
      const shown = slot.elecClashNames.slice(0, 6).join(', ');
      const extra = slot.elecClashNames.length > 6 ? ` +${slot.elecClashNames.length - 6} more` : '';
      note.innerHTML = `<div class="shift-warn-box"><span class="shift-warn-icon">⚠</span> <div><strong>Some students may have an elective:</strong> ${shown}${extra}</div></div>`;
      modalContent.appendChild(note);
    }

    modal.classList.remove('hidden-modal');
    modal.setAttribute('aria-hidden', 'false');
    const closeBtn = document.getElementById('modal-close-btn');
    closeBtn.onclick = closeModal;
    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };
  }

  // Public API
  return {
    init,
    toggleFilterPanel,
    toggleTheme,
    selectBatch,
    setViewMode,
    manualJumpToDay,
    toggleSemester,
    toggleSeries,
    toggleBatchGrid,
    forceUpdateCheck,
    toggleCustomMode,
    takeScreenshot,
    openElectiveModal,
    closeElectiveModal,
    exitShiftMode
  };
})();

// Start
document.addEventListener('DOMContentLoaded', () => {
  TimetableApp.init();

  // Check for updates immediately on load
  setTimeout(() => TimetableApp.forceUpdateCheck(), 1000);
});

// Check for updates whenever internet comes back
window.addEventListener('online', () => {
  console.log("Back online! Checking for data...");
  TimetableApp.forceUpdateCheck();
});

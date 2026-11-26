const SETTINGS = window.APP_SETTINGS;
let currentSemester = localStorage.getItem("vaertsplan_active_semester") || SETTINGS.defaultSemester;

let state = {
    semester: currentSemester,
    sourceName: "Ny plan",
    lastSyncedAt: null,
    rules: null,
    teachers: [],
    shifts: [],
    activities: [],
    acknowledgedFindings: []
};

let baseSignature = null;
let hasLocalChanges = false;
let selectedActivityTeachers = new Set();
let editingActivityId = null;

window.teacherOverviewMode = "semester";
window.semesterSnapshots = { efteraar: null, foraar: null };

function getStorageKey(sem) {
    return `vaertsplan_v8_${sem}`;
}

function getEffectiveRules() {
    const base = SETTINGS.semesters[currentSemester].rules;
    return { ...base, ...(state.rules || {}) };
}

function getSetupPath(sem = currentSemester) {
    const cfg = SETTINGS.semesters[sem] || {};
    return cfg.setupJsonPath || cfg.defaultJsonPath || `./data/${sem}.json`;
}

function getPlanPath(sem = currentSemester) {
    const cfg = SETTINGS.semesters[sem] || {};
    return cfg.planJsonPath || `./data/plan_${sem}.json`;
}

function setStatusBadge(text, tooltip = "") {
    const badge = document.getElementById("data-source-badge");
    if (!badge) return;
    badge.textContent = text;
    badge.title = tooltip || text;
}

// --- NORMALISERING & KOMPRIMERING AF AKTIVITETER ---
function normalizeActivities(activities, rules) {
    return (activities || []).map((act, idx) => {
        const type = act.type || "school_trip";
        const isTrip = type === "school_trip";
        const isEvent = type === "event_host";
        const wkndRate = isTrip ? rules.tripHostHours : rules.weekendHours;
        const calcHours = (w, d, e) => w * wkndRate + d * rules.weekdayHours + e * rules.weekdayHours;

        if (Array.isArray(act.credits)) {
            const existingMap = new Map(act.credits.map(c => [c.teacher, c]));
            const teacherIds = [...new Set([
                ...(Array.isArray(act.teachers) ? act.teachers : []),
                ...act.credits.map(c => c.teacher)
            ])].filter(Boolean);

            const credits = teacherIds.map(tId => {
                const c = existingMap.get(tId) || {};
                const w = c.tripWeekendHosts !== undefined ? Number(c.tripWeekendHosts) : (isTrip ? 1 : 0);
                const d = c.tripDayHosts !== undefined ? Number(c.tripDayHosts) : (isTrip ? 1 : 0);
                const e = c.eventHosts !== undefined ? Number(c.eventHosts) : (isEvent ? 1 : 0);
                const hrs = c.hours !== undefined ? Number(c.hours) : calcHours(w, d, e);
                return { teacher: tId, tripWeekendHosts: w, tripDayHosts: d, eventHosts: e, hours: hrs };
            });

            return {
                id: act.id || (Date.now() + idx),
                type,
                title: act.title || "Skolerejse",
                start: act.start,
                end: act.end || act.start,
                bufferDays: act.bufferDays !== undefined ? Number(act.bufferDays) : rules.defaultTripBufferDays,
                calendarLocked: Boolean(act.calendarLocked),
                noSchoolHosts: Boolean(act.noSchoolHosts),
                credits
            };
        }

        const shared = (act.credits && typeof act.credits === "object") ? act.credits : {};
        const defWknd = shared.tripWeekendHosts !== undefined ? Number(shared.tripWeekendHosts) : (isTrip ? 1 : 0);
        const defDay = shared.tripDayHosts !== undefined ? Number(shared.tripDayHosts) : (isTrip ? 1 : 0);
        const defEvt = shared.eventHosts !== undefined ? Number(shared.eventHosts) : (isEvent ? 1 : 0);
        const overrides = shared.overrides || {};

        const teacherIds = [...new Set([
            ...(Array.isArray(act.teachers) ? act.teachers : []),
            ...Object.keys(overrides)
        ])].filter(Boolean);

        const credits = teacherIds.map(tId => {
            const ov = overrides[tId] || {};
            const w = ov.tripWeekendHosts !== undefined ? Number(ov.tripWeekendHosts) : defWknd;
            const d = ov.tripDayHosts !== undefined ? Number(ov.tripDayHosts) : defDay;
            const e = ov.eventHosts !== undefined ? Number(ov.eventHosts) : defEvt;
            const hrs = ov.hours !== undefined ? Number(ov.hours) : calcHours(w, d, e);
            return {
                teacher: tId,
                tripWeekendHosts: w,
                tripDayHosts: d,
                eventHosts: e,
                hours: hrs
            };
        });

        return {
            id: act.id || (Date.now() + idx),
            type,
            title: act.title || "Skolerejse",
            start: act.start,
            end: act.end || act.start,
            bufferDays: act.bufferDays !== undefined ? Number(act.bufferDays) : rules.defaultTripBufferDays,
            calendarLocked: Boolean(act.calendarLocked),
            noSchoolHosts: Boolean(act.noSchoolHosts),
            credits
        };
    });
}

window.compactActivitiesForJson = function(activities, rules) {
    return (activities || []).map(act => {
        const list = Array.isArray(act.credits) ? act.credits : [];
        const teachers = list.map(c => c.teacher);

        const baseCredit = list[0] || {
            tripWeekendHosts: act.type === "school_trip" ? 1 : 0,
            tripDayHosts: act.type === "school_trip" ? 1 : 0,
            eventHosts: 0,
            hours: act.type === "school_trip"
                ? (rules.tripHostHours + rules.weekdayHours)
                : (act.type === "event_host" ? rules.weekdayHours : 0)
        };

        const creditsObj = {
            tripWeekendHosts: baseCredit.tripWeekendHosts,
            tripDayHosts: baseCredit.tripDayHosts,
            eventHosts: baseCredit.eventHosts,
            hours: baseCredit.hours
        };

        const overrides = {};
        list.forEach(c => {
            if (
                c.tripWeekendHosts !== baseCredit.tripWeekendHosts ||
                c.tripDayHosts !== baseCredit.tripDayHosts ||
                c.eventHosts !== baseCredit.eventHosts ||
                c.hours !== baseCredit.hours
            ) {
                overrides[c.teacher] = {
                    tripWeekendHosts: c.tripWeekendHosts,
                    tripDayHosts: c.tripDayHosts,
                    eventHosts: c.eventHosts,
                    hours: c.hours
                };
            }
        });

        if (Object.keys(overrides).length > 0) {
            creditsObj.overrides = overrides;
        }

        return {
            type: act.type,
            title: act.title,
            start: act.start,
            end: act.end,
            bufferDays: act.bufferDays,
            calendarLocked: Boolean(act.calendarLocked),
            noSchoolHosts: Boolean(act.noSchoolHosts),
            teachers,
            credits: creditsObj
        };
    });
};

// --- FLYT REJSEDELTAGERE FRA REGNEARKETS SKOLEKOLONNE TIL REJSEVÆRTER ---
function reconcileActivityTripSlots(targetState = state) {
    const lockFromSheet = SETTINGS.csvMapping?.lockSheetAssignments !== false;
    (targetState.shifts || []).forEach(s => {
        const noSchoolActs = (targetState.activities || []).filter(a =>
            a.type === "school_trip" && a.noSchoolHosts && s.date >= a.start && s.date < a.end
        );
        if (noSchoolActs.length === 0) return;

        const participants = new Set(noSchoolActs.flatMap(a => (a.credits || []).map(c => c.teacher)));
        const existingTripIds = new Set((s.tripSlots || []).map(ts => ts.teacherId));
        if (!Array.isArray(s.tripSlots)) s.tripSlots = [];

        (s.assigned || []).forEach(tId => {
            if (tId && participants.has(tId) && !existingTripIds.has(tId)) {
                s.tripSlots.push({
                    teacherId: tId,
                    activityId: noSchoolActs[0].id,
                    isWeekendCredit: s.isWeekend,
                    locked: lockFromSheet,
                    fromSheet: true,
                    isAutoDraft: false
                });
                existingTripIds.add(tId);
            }
        });

        s.reqHosts = 0;
        s.assigned = [];
        s.locked = [];
        s.fromSheet = [];
        s.isAutoDraft = [];
    });
}

// --- UDTRÆK & PÅFØRING AF VAGTER TIL/FRA PLAN_*.JSON ---
function extractPlanShifts(shifts, includeUnlocked = true) {
    const lockedShifts = {};
    (shifts || []).forEach(s => {
        const effLen = s.reqHosts || 0;
        if (effLen <= 0 || !Array.isArray(s.assigned)) return;
        const row = s.assigned.slice(0, effLen).map((id, idx) => {
            if (!id) return null;
            return (includeUnlocked || s.locked?.[idx]) ? id : null;
        });
        while (row.length > 0 && row[row.length - 1] === null) {
            row.pop();
        }
        if (row.length > 0) {
            lockedShifts[s.date] = row;
        }
    });
    return lockedShifts;
}

function extractPlanTripSlots(shifts, includeUnlocked = true) {
    const lockedTripSlots = {};
    (shifts || []).forEach(s => {
        const list = (s.tripSlots || []).filter(ts => ts.teacherId && (includeUnlocked || ts.locked));
        if (list.length > 0) {
            lockedTripSlots[s.date] = list.map(ts => ({
                teacherId: ts.teacherId,
                isWeekendCredit: Boolean(ts.isWeekendCredit)
            }));
        }
    });
    return lockedTripSlots;
}

function applyLockedShiftsOverlay(shifts, lockedShifts, lockedTripSlots = null, activitiesList = state.activities) {
    if (lockedShifts && typeof lockedShifts === "object") {
        shifts.forEach(s => {
            const lockedRow = lockedShifts[s.date];
            if (!Array.isArray(lockedRow)) return;

            const neededLen = Math.max(s.reqHosts, lockedRow.length);
            s.reqHosts = neededLen;
            if (!Array.isArray(s.assigned)) s.assigned = Array(neededLen).fill(null);
            if (!Array.isArray(s.locked)) s.locked = Array(neededLen).fill(false);
            if (!Array.isArray(s.isAutoDraft)) s.isAutoDraft = Array(neededLen).fill(false);

            while (s.assigned.length < neededLen) s.assigned.push(null);
            while (s.locked.length < neededLen) s.locked.push(false);
            while (s.isAutoDraft.length < neededLen) s.isAutoDraft.push(false);

            lockedRow.forEach((teacherId, idx) => {
                if (teacherId) {
                    s.assigned[idx] = teacherId;
                    s.locked[idx] = true;
                    s.isAutoDraft[idx] = false;
                }
            });
        });
    }

    if (lockedTripSlots && typeof lockedTripSlots === "object") {
        shifts.forEach(s => {
            const list = lockedTripSlots[s.date];
            if (!Array.isArray(list)) return;
            const matchingAct = (activitiesList || []).find(a => s.date >= a.start && s.date <= a.end);
            const existingIds = new Set((s.tripSlots || []).map(ts => ts.teacherId));
            if (!Array.isArray(s.tripSlots)) s.tripSlots = [];

            list.forEach(item => {
                if (item.teacherId && !existingIds.has(item.teacherId)) {
                    s.tripSlots.push({
                        teacherId: item.teacherId,
                        activityId: matchingAct ? matchingAct.id : null,
                        isWeekendCredit: Boolean(item.isWeekendCredit),
                        locked: true,
                        isAutoDraft: false
                    });
                    existingIds.add(item.teacherId);
                }
            });
        });
    }
}

// 1) Bygger REN OPSÆTNINGS-JSON (efteraar.json / foraar.json -> kun activities & rules)
window.buildSetupPayload = function(currentState, rules) {
    const payload = {
        semester: currentState.semester || currentSemester,
        activities: window.compactActivitiesForJson(currentState.activities, rules)
    };
    if (currentState.rules) {
        payload.rules = currentState.rules;
    }
    return payload;
};

// 2) Bygger REN PLAN-JSON (plan_efteraar.json / plan_foraar.json -> kun vagtfordeling)
window.buildPlanPayload = function(currentState, includeUnlocked = true) {
    const payload = {
        semester: currentState.semester || currentSemester,
        updatedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
        lockedShifts: extractPlanShifts(currentState.shifts, includeUnlocked),
        lockedTripSlots: extractPlanTripSlots(currentState.shifts, includeUnlocked)
    };
    if (Array.isArray(currentState.acknowledgedFindings) && currentState.acknowledgedFindings.length > 0) {
        payload.acknowledgedFindings = currentState.acknowledgedFindings;
    }
    return payload;
};

// Henter både opsætningsfil (efteraar.json) og planfil (plan_efteraar.json) fra serveren
async function fetchJsonOptional(path) {
    if (!path) return { text: null, data: null };
    try {
        const bustUrl = path + (path.includes("?") ? "&" : "?") + "t=" + Date.now();
        const res = await fetch(bustUrl);
        if (res.ok) {
            const text = (await res.text()).trim();
            return { text, data: JSON.parse(text) };
        }
    } catch {}
    return { text: null, data: null };
}

async function fetchSemesterDiskFiles(semKey) {
    const setupPath = getSetupPath(semKey);
    const planPath = getPlanPath(semKey);
    const [setupRes, planRes] = await Promise.all([
        fetchJsonOptional(setupPath),
        fetchJsonOptional(planPath)
    ]);

    const setupData = setupRes.data;
    const planData = planRes.data;

    // Bagudkompatibilitet: Hvis plan_*.json ikke findes endnu, men efteraar.json har gamle lockedShifts, læses de stadig
    const effectiveLockedShifts = planData?.lockedShifts || setupData?.lockedShifts || null;
    const effectiveLockedTrips = planData?.lockedTripSlots || setupData?.lockedTripSlots || null;
    const effectiveAcked = planData?.acknowledgedFindings || setupData?.acknowledgedFindings || [];
    const signature = `${setupRes.text || ""}|||${planRes.text || ""}`;

    return {
        setupPath: setupPath.replace("./", ""),
        planPath: planPath.replace("./", ""),
        hasSetup: Boolean(setupData),
        hasPlan: Boolean(planData),
        setupData,
        planData,
        effectiveLockedShifts,
        effectiveLockedTrips,
        effectiveAcked,
        signature
    };
}

// --- INITIALISERING ---
async function initApp() {
    const semSelect = document.getElementById("semester-select");
    if (semSelect) semSelect.value = currentSemester;

    const rawSaved = localStorage.getItem(getStorageKey(currentSemester));
    const parsedWrapper = rawSaved ? JSON.parse(rawSaved) : null;
    const savedState = parsedWrapper ? (parsedWrapper.state || parsedWrapper) : null;
    const savedSig = parsedWrapper?.baseSignature ?? parsedWrapper?.baseFileText ?? null;
    const savedDirty = parsedWrapper ? Boolean(parsedWrapper.dirty ?? true) : false;

    const disk = await fetchSemesterDiskFiles(currentSemester);
    const filesExistOnDisk = disk.hasSetup || disk.hasPlan;
    const diskChangedSinceSave = filesExistOnDisk && savedSig !== null && savedSig !== disk.signature;

    // Brug filerne på serveren hvis (a) ingen lokal state, (b) ingen ugemte ændringer, eller (c) server-filerne er ændret siden sidst
    if (filesExistOnDisk && (!savedState || !savedDirty || diskChangedSinceSave)) {
        const customRules = disk.setupData?.rules || null;
        const baseRules = { ...SETTINGS.semesters[currentSemester].rules, ...(customRules || {}) };
        const rawActivities = disk.setupData?.activities || SETTINGS.semesters[currentSemester].presetActivities || [];

        state = {
            semester: currentSemester,
            sourceName: disk.hasPlan ? disk.planPath : disk.setupPath,
            lastSyncedAt: savedState?.lastSyncedAt || null,
            rules: customRules,
            teachers: savedState?.teachers || [],
            shifts: savedState?.shifts || [],
            activities: normalizeActivities(rawActivities, baseRules),
            acknowledgedFindings: disk.effectiveAcked
        };

        state.shifts.forEach(s => {
            s.locked = Array(s.reqHosts).fill(false);
            s.assigned = Array(s.reqHosts).fill(null);
            s.tripSlots = [];
        });
        applyLockedShiftsOverlay(state.shifts, disk.effectiveLockedShifts, disk.effectiveLockedTrips, state.activities);
        reconcileActivityTripSlots(state);

        baseSignature = disk.signature;
        hasLocalChanges = false;
        persistWrapper();

        const labelSource = disk.hasPlan ? `📌 Delt plan (${disk.planPath})` : `📁 Opsætning (${disk.setupPath})`;
        if (SETTINGS.semesters[currentSemester].googleSheetCsvUrl) {
            await syncFromGoogleSheet(true, disk.effectiveLockedShifts, disk.effectiveLockedTrips, labelSource);
        } else {
            onDataLoaded(labelSource);
        }
        return;
    }

    // Hvis brugeren sidder midt i et lokalt udkast i browseren (som endnu ikke er gemt til plan_*.json)
    if (savedState) {
        state = savedState;
        if (!Array.isArray(state.acknowledgedFindings)) state.acknowledgedFindings = [];
        state.activities = normalizeActivities(state.activities, getEffectiveRules());
        reconcileActivityTripSlots(state);
        baseSignature = disk.signature;
        hasLocalChanges = true;
        persistWrapper();
        onDataLoaded(`📝 Lokalt udkast`, `Ikke gemt i ${disk.planPath} endnu · Gå til 'Regler & Filer' for at gemme`);
        return;
    }

    // Helt frisk start uden filer
    state = {
        semester: currentSemester,
        sourceName: "Ny plan",
        lastSyncedAt: null,
        rules: null,
        teachers: [],
        shifts: [],
        activities: normalizeActivities(SETTINGS.semesters[currentSemester].presetActivities || [], getEffectiveRules()),
        acknowledgedFindings: []
    };
    baseSignature = disk.signature;
    hasLocalChanges = false;

    if (SETTINGS.semesters[currentSemester].googleSheetCsvUrl) {
        await syncFromGoogleSheet(true);
    } else {
        onDataLoaded(`Klar`, `Opret ${disk.setupPath} / ${disk.planPath} under Regler & Filer`);
    }
}

function persistWrapper() {
    state.semester = currentSemester;
    window.semesterSnapshots[currentSemester] = state;
    localStorage.setItem(getStorageKey(currentSemester), JSON.stringify({
        baseSignature,
        dirty: hasLocalChanges,
        state
    }));
}

function switchSemester(newSem) {
    currentSemester = newSem;
    localStorage.setItem("vaertsplan_active_semester", newSem);
    selectedActivityTeachers.clear();
    editingActivityId = null;
    initApp();
}

function saveState(rerender = true) {
    hasLocalChanges = true;
    persistWrapper();
    const planShort = getPlanPath().replace("./", "");
    setStatusBadge(
        "📝 Lokalt udkast",
        `Ændringer ligger kun i din browser · Gem '${planShort}' under 'Regler & Filer' for at dele planen`
    );
    if (rerender) renderAll();
}

function onDataLoaded(badgeText, tooltip = "") {
    setStatusBadge(badgeText, tooltip);
    populateMonthFilter();
    renderAll();
    preloadOtherSemesters();
}

function renderAll() {
    window.AppUI.renderAll(state, getEffectiveRules(), selectedActivityTeachers, editingActivityId);
}

// --- ÅRSOVERSIGT: INDLÆS BEGGE SEMESTRE ---
async function loadSemesterSnapshot(semKey, forceFresh = false) {
    if (semKey === currentSemester && !forceFresh) {
        window.semesterSnapshots[semKey] = state;
        return state;
    }

    if (!forceFresh) {
        const rawSaved = localStorage.getItem(getStorageKey(semKey));
        if (rawSaved) {
            const parsed = JSON.parse(rawSaved);
            const savedSt = parsed.state || parsed;
            if (savedSt && Array.isArray(savedSt.teachers) && savedSt.teachers.length > 0) {
                savedSt.activities = normalizeActivities(savedSt.activities, {
                    ...SETTINGS.semesters[semKey].rules,
                    ...(savedSt.rules || {})
                });
                reconcileActivityTripSlots(savedSt);
                window.semesterSnapshots[semKey] = savedSt;
                return savedSt;
            }
        }
    }

    const semCfg = SETTINGS.semesters[semKey];
    if (!semCfg) return null;

    const disk = await fetchSemesterDiskFiles(semKey);
    const customRules = disk.setupData?.rules || null;
    const baseRules = { ...semCfg.rules, ...(customRules || {}) };

    let snap = {
        semester: semKey,
        rules: customRules,
        teachers: [],
        shifts: [],
        activities: normalizeActivities(disk.setupData?.activities || semCfg.presetActivities || [], baseRules)
    };

    if (semCfg.googleSheetCsvUrl) {
        try {
            const bustUrl = semCfg.googleSheetCsvUrl + (semCfg.googleSheetCsvUrl.includes("?") ? "&" : "?") + "t=" + Date.now();
            const res = await fetch(bustUrl);
            if (res.ok) {
                const csvText = await res.text();
                snap = window.SheetParser.parseAndMerge(csvText, "Google Sheets", snap, baseRules);
            }
        } catch {}
    }

    if (disk.effectiveLockedShifts || disk.effectiveLockedTrips) {
        snap.shifts.forEach(s => {
            s.locked = Array(s.reqHosts).fill(false);
            s.tripSlots = [];
        });
        applyLockedShiftsOverlay(snap.shifts, disk.effectiveLockedShifts, disk.effectiveLockedTrips, snap.activities);
    }
    snap.activities = normalizeActivities(snap.activities, baseRules);
    reconcileActivityTripSlots(snap);
    window.semesterSnapshots[semKey] = snap;
    return snap;
}

async function preloadOtherSemesters() {
    window.semesterSnapshots[currentSemester] = state;
    for (const semKey of Object.keys(SETTINGS.semesters)) {
        if (semKey !== currentSemester && !window.semesterSnapshots[semKey]) {
            await loadSemesterSnapshot(semKey, false);
        }
    }
    if (window.teacherOverviewMode === "year") {
        renderAll();
    }
}

async function setTeacherOverviewMode(mode) {
    window.teacherOverviewMode = mode;
    if (mode === "year") {
        window.semesterSnapshots[currentSemester] = state;
        renderAll();
        for (const semKey of Object.keys(SETTINGS.semesters)) {
            if (!window.semesterSnapshots[semKey]) {
                await loadSemesterSnapshot(semKey, false);
            }
        }
    }
    renderAll();
}

async function refreshAllSemestersForYear() {
    await syncFromGoogleSheet(false);
    for (const semKey of Object.keys(SETTINGS.semesters)) {
        if (semKey !== currentSemester) {
            await loadSemesterSnapshot(semKey, true);
        }
    }
    renderAll();
}

// --- OPDATERING FRA GOOGLE SHEET ---
async function syncFromGoogleSheet(keepClean = false, explicitLockedShifts = null, explicitLockedTrips = null, customBadgeLabel = null) {
    const url = SETTINGS.semesters[currentSemester].googleSheetCsvUrl;
    if (!url) {
        alert("Der er ikke sat et CSV-link for dette semester i settings.js.");
        return;
    }
    setStatusBadge("⏳ Henter...");
    try {
        const bustUrl = url + (url.includes("?") ? "&" : "?") + "t=" + Date.now();
        const res = await fetch(bustUrl);
        if (!res.ok) throw new Error("Netværksfejl");
        const csvText = await res.text();

        state = window.SheetParser.parseAndMerge(csvText, "Google Sheets", state, getEffectiveRules());
        if (explicitLockedShifts || explicitLockedTrips) {
            applyLockedShiftsOverlay(state.shifts, explicitLockedShifts, explicitLockedTrips, state.activities);
        }
        state.activities = normalizeActivities(state.activities, getEffectiveRules());
        reconcileActivityTripSlots(state);

        if (keepClean) {
            hasLocalChanges = false;
            persistWrapper();
            const label = customBadgeLabel || `📁 ${getSetupPath().replace("./", "")}`;
            onDataLoaded(`${label} · kl. ${state.lastSyncedAt}`);
        } else {
            saveState(true);
        }
    } catch (err) {
        alert("Kunne ikke hente fra regneark: " + err.message);
        setStatusBadge("❌ Fejl", err.message);
    }
}

// --- AUTO-UDKAST & TILDELING ---
function generateOptimalDraft() {
    if (!confirm("Vil du generere et samlet optimalt forslag for både rejseværter og skoleværter? (Alle låste vagter 🔒 bevares)")) return;
    state = window.HostPlanner.generateOptimalDraft(state, getEffectiveRules());
    saveState();
}

function clearUnlockedDrafts() {
    if (!confirm("Vil du rydde alle ulåste vagter (inkl. ulåste rejsevagter)?")) return;
    state.shifts.forEach(s => {
        for (let i = 0; i < s.reqHosts; i++) {
            if (!s.locked?.[i]) {
                s.assigned[i] = null;
                if (s.isAutoDraft) s.isAutoDraft[i] = false;
            }
        }
        if (Array.isArray(s.tripSlots)) {
            s.tripSlots = s.tripSlots.filter(ts => ts.locked);
        }
    });
    saveState();
}

function assignHost(shiftId, slotIndex, teacherId) {
    const shift = state.shifts.find(s => s.id === shiftId);
    if (!shift || shift.locked?.[slotIndex]) return;
    shift.assigned[slotIndex] = teacherId || null;
    if (!Array.isArray(shift.isAutoDraft)) shift.isAutoDraft = Array(shift.reqHosts).fill(false);
    shift.isAutoDraft[slotIndex] = false;
    if (!teacherId) shift.locked[slotIndex] = false;
    saveState();
}

function toggleLock(shiftId, slotIndex) {
    const shift = state.shifts.find(s => s.id === shiftId);
    if (!shift || !shift.assigned[slotIndex]) return;
    if (!Array.isArray(shift.locked)) shift.locked = Array(shift.reqHosts).fill(false);
    if (!Array.isArray(shift.fromSheet)) shift.fromSheet = Array(shift.reqHosts).fill(false);
    shift.locked[slotIndex] = !shift.locked[slotIndex];
    shift.fromSheet[slotIndex] = false;
    if (shift.locked[slotIndex] && shift.isAutoDraft) shift.isAutoDraft[slotIndex] = false;
    saveState();
}

function lockAllAssigned() {
    state.shifts.forEach(s => {
        if (!Array.isArray(s.locked)) s.locked = Array(s.reqHosts).fill(false);
        s.assigned.forEach((id, idx) => {
            if (id) {
                s.locked[idx] = true;
                if (s.isAutoDraft) s.isAutoDraft[idx] = false;
            }
        });
        (s.tripSlots || []).forEach(ts => {
            if (ts.teacherId) {
                ts.locked = true;
                ts.isAutoDraft = false;
            }
        });
    });
    saveState();
}

function unlockAllAssigned() {
    if (!confirm("Vil du låse alle vagter op i din browser, så de kan redigeres eller genberegnes?")) return;
    state.shifts.forEach(s => {
        if (Array.isArray(s.locked)) s.locked = s.locked.map(() => false);
        if (Array.isArray(s.fromSheet)) s.fromSheet = s.fromSheet.map(() => false);
        (s.tripSlots || []).forEach(ts => {
            ts.locked = false;
            ts.fromSheet = false;
        });
    });
    state.activities.forEach(a => { a.calendarLocked = false; });
    saveState();
}

function setShiftCategory(shiftId, newCat) {
    const shift = state.shifts.find(s => s.id === shiftId);
    if (shift) {
        shift.category = newCat || "";
        saveState();
    }
}

// --- ANALYSE-HANDLINGER ---
function toggleFindingAck(findingId) {
    if (!Array.isArray(state.acknowledgedFindings)) state.acknowledgedFindings = [];
    const idx = state.acknowledgedFindings.indexOf(findingId);
    if (idx === -1) state.acknowledgedFindings.push(findingId);
    else state.acknowledgedFindings.splice(idx, 1);
    saveState();
}

function swapHostOnShift(shiftId, slotIndex, newTeacherId) {
    const shift = state.shifts.find(s => s.id === shiftId);
    if (!shift || !newTeacherId) return;
    shift.assigned[slotIndex] = newTeacherId;
    if (!Array.isArray(shift.locked)) shift.locked = Array(shift.reqHosts).fill(false);
    if (!Array.isArray(shift.fromSheet)) shift.fromSheet = Array(shift.reqHosts).fill(false);
    if (!Array.isArray(shift.isAutoDraft)) shift.isAutoDraft = Array(shift.reqHosts).fill(false);
    shift.locked[slotIndex] = false;
    shift.fromSheet[slotIndex] = false;
    shift.isAutoDraft[slotIndex] = false;
    saveState();
}

function removeHostFromAnalysis(shiftId, slotIndex) {
    const shift = state.shifts.find(s => s.id === shiftId);
    if (!shift) return;
    shift.assigned[slotIndex] = null;
    if (Array.isArray(shift.locked)) shift.locked[slotIndex] = false;
    if (Array.isArray(shift.fromSheet)) shift.fromSheet[slotIndex] = false;
    if (Array.isArray(shift.isAutoDraft)) shift.isAutoDraft[slotIndex] = false;
    saveState();
}

// --- REJSEVÆRT-HANDLINGER PÅ ENKELTE DAGE ---
function assignTripHost(shiftId, teacherId, activityId) {
    const shift = state.shifts.find(s => s.id === shiftId);
    if (!shift || !teacherId) return;
    if (!Array.isArray(shift.tripSlots)) shift.tripSlots = [];

    const act = state.activities.find(a => a.id === activityId);
    let isWeekendCredit = shift.isWeekend;
    if (act && act.type !== "event_host") {
        const prog = window.HostPlanner.getActivityProgress(state, act)[teacherId];
        if (prog && prog.remWknd > 0 && prog.remDay === 0) isWeekendCredit = true;
        else if (prog && prog.remDay > 0 && prog.remWknd === 0) isWeekendCredit = false;
    }

    shift.tripSlots.push({
        teacherId,
        activityId: activityId || null,
        isWeekendCredit,
        locked: false,
        isAutoDraft: false
    });
    saveState();
}

function removeTripHost(shiftId, tripSlotIndex) {
    const shift = state.shifts.find(s => s.id === shiftId);
    if (!shift || !Array.isArray(shift.tripSlots)) return;
    if (shift.tripSlots[tripSlotIndex]?.locked) return;
    shift.tripSlots.splice(tripSlotIndex, 1);
    saveState();
}

function toggleTripSlotLock(shiftId, tripSlotIndex) {
    const shift = state.shifts.find(s => s.id === shiftId);
    if (!shift || !Array.isArray(shift.tripSlots) || !shift.tripSlots[tripSlotIndex]) return;
    shift.tripSlots[tripSlotIndex].locked = !shift.tripSlots[tripSlotIndex].locked;
    if (shift.tripSlots[tripSlotIndex].locked) {
        shift.tripSlots[tripSlotIndex].isAutoDraft = false;
        shift.tripSlots[tripSlotIndex].fromSheet = false;
    }
    saveState();
}

function autoDistributeActivity(actId) {
    state = window.HostPlanner.distributeTripHosts(state, getEffectiveRules(), actId);
    saveState();
}

// --- SKOLEREJSER & ARRANGEMENTER (FORMULAR) ---
function toggleActivityTeacher(tId) {
    if (selectedActivityTeachers.has(tId)) selectedActivityTeachers.delete(tId);
    else selectedActivityTeachers.add(tId);
    renderAll();
}

function onActivityTypeChange() {
    renderAll();
}

function recalcCreditRow(inputEl) {
    const tr = inputEl.closest("tr");
    const r = getEffectiveRules();
    const isTrip = document.getElementById("act-type")?.value === "school_trip";
    const wkndRate = isTrip ? r.tripHostHours : r.weekendHours;
    const wknd = parseFloat(tr.querySelector(".cr-trip-wknd")?.value) || 0;
    const day = parseFloat(tr.querySelector(".cr-trip-day")?.value) || 0;
    const total = wknd + day;
    const hrs = wknd * wkndRate + day * r.weekdayHours;
    tr.querySelector(".cr-summary").innerHTML = `<strong>${total}</strong> værtsskab (${hrs} t)`;
}

function saveActivity() {
    const type = document.getElementById("act-type").value;
    const title = document.getElementById("act-title").value.trim();
    const start = document.getElementById("act-start").value;
    const end = document.getElementById("act-end").value || start;
    const r = getEffectiveRules();
    const bufferDays = parseInt(document.getElementById("act-buffer").value, 10) ?? r.defaultTripBufferDays;

    const noSchoolHostsCheckbox = document.getElementById("act-no-school");
    const noSchoolHosts = noSchoolHostsCheckbox ? noSchoolHostsCheckbox.checked : false;

    if (!title || !start || selectedActivityTeachers.size === 0) {
        alert("Udfyld titel, startdato og vælg mindst én lærer.");
        return;
    }

    const wkndRate = type === "school_trip" ? r.tripHostHours : r.weekendHours;
    const credits = [];
    if (type === "absence") {
        selectedActivityTeachers.forEach(tId => {
            credits.push({ teacher: tId, tripWeekendHosts: 0, tripDayHosts: 0, eventHosts: 0, hours: 0 });
        });
    } else {
        document.querySelectorAll("#act-credits-body tr").forEach(tr => {
            const tId = tr.dataset.teacher;
            const tripWeekendHosts = parseFloat(tr.querySelector(".cr-trip-wknd")?.value) || 0;
            const tripDayHosts = parseFloat(tr.querySelector(".cr-trip-day")?.value) || 0;
            const hours = tripWeekendHosts * wkndRate + tripDayHosts * r.weekdayHours;
            credits.push({ teacher: tId, tripWeekendHosts, tripDayHosts, eventHosts: 0, hours });
        });
    }

    const payload = {
        id: editingActivityId || Date.now(),
        type,
        title,
        start,
        end: end < start ? start : end,
        bufferDays,
        calendarLocked: false,
        noSchoolHosts,
        credits
    };

    if (editingActivityId) {
        const idx = state.activities.findIndex(a => a.id === editingActivityId);
        if (idx !== -1) state.activities[idx] = { ...state.activities[idx], ...payload };
    } else {
        state.activities.push(payload);
    }

    reconcileActivityTripSlots(state);
    cancelEditActivity();
    saveState();
}

function editActivity(id) {
    const act = state.activities.find(a => a.id === id);
    if (!act) return;
    editingActivityId = id;
    document.getElementById("act-type").value = act.type;
    document.getElementById("act-title").value = act.title;
    document.getElementById("act-start").value = act.start;
    document.getElementById("act-end").value = act.end;
    document.getElementById("act-buffer").value = act.bufferDays;

    const noSchoolCheckbox = document.getElementById("act-no-school");
    if (noSchoolCheckbox) noSchoolCheckbox.checked = Boolean(act.noSchoolHosts);

    selectedActivityTeachers = new Set((act.credits || []).map(c => c.teacher));
    renderAll();
    document.getElementById("tab-activities").scrollIntoView({ behavior: "smooth" });
}

function cancelEditActivity() {
    editingActivityId = null;
    document.getElementById("act-title").value = "";
    document.getElementById("act-buffer").value = getEffectiveRules().defaultTripBufferDays;

    const noSchoolCheckbox = document.getElementById("act-no-school");
    if (noSchoolCheckbox) noSchoolCheckbox.checked = false;

    selectedActivityTeachers.clear();
    renderAll();
}

function lockTripInCalendar(id) {
    const act = state.activities.find(a => a.id === id);
    if (!act) return;

    state = window.HostPlanner.distributeTripHosts(state, getEffectiveRules(), id);
    const updatedAct = state.activities.find(a => a.id === id);
    const participantIds = new Set((updatedAct?.credits || []).map(c => c.teacher));

    state.shifts.forEach(s => {
        if (s.date >= updatedAct.start && s.date <= updatedAct.end) {
            s.assigned.forEach((tId, idx) => {
                if (participantIds.has(tId)) {
                    if (!Array.isArray(s.locked)) s.locked = Array(s.reqHosts).fill(false);
                    s.locked[idx] = true;
                }
            });
            (s.tripSlots || []).forEach(ts => {
                if (ts.activityId === id || participantIds.has(ts.teacherId)) {
                    ts.locked = true;
                    ts.isAutoDraft = false;
                }
            });
        }
    });

    updatedAct.calendarLocked = true;
    saveState();
}

function unlockTripInCalendar(id) {
    const act = state.activities.find(a => a.id === id);
    if (!act) return;
    const participantIds = new Set((act.credits || []).map(c => c.teacher));

    state.shifts.forEach(s => {
        if (s.date >= act.start && s.date <= act.end) {
            if (Array.isArray(s.locked)) {
                s.assigned.forEach((tId, idx) => {
                    if (participantIds.has(tId)) s.locked[idx] = false;
                });
            }
            (s.tripSlots || []).forEach(ts => {
                if (ts.activityId === id || participantIds.has(ts.teacherId)) {
                    ts.locked = false;
                }
            });
        }
    });

    act.calendarLocked = false;
    saveState();
}

function removeActivity(id) {
    if (!confirm("Vil du slette denne registrering?")) return;
    state.activities = state.activities.filter(a => a.id !== id);
    state.shifts.forEach(s => {
        if (Array.isArray(s.tripSlots)) {
            s.tripSlots = s.tripSlots.filter(ts => ts.activityId !== id);
        }
    });
    if (editingActivityId === id) cancelEditActivity();
    saveState();
}

// --- REGLER & SEPARAT FIL-EKSPORT (OPSÆTNING VS. PLAN) ---
function saveCentralRules() {
    const base = getEffectiveRules();
    state.rules = {
        ...base,
        weekdayHours: parseFloat(document.getElementById("rule-weekday-hrs").value) || 0,
        weekendHours: parseFloat(document.getElementById("rule-weekend-hrs").value) || 0,
        tripHostHours: parseFloat(document.getElementById("rule-trip-hrs").value) || 0,
        eventHostHours: parseFloat(document.getElementById("rule-event-hrs").value) || 0,
        minRestDaysBetweenShifts: parseInt(document.getElementById("rule-rest-days").value, 10) || 0,
        defaultTripBufferDays: parseInt(document.getElementById("rule-trip-buffer").value, 10) || 7
    };
    state.activities = normalizeActivities(state.activities, state.rules);
    saveState();
    alert("Timetakster og regler er opdateret (husk at gemme foraar.json / efteraar.json eller settings.js, hvis det skal gælde permanent).");
}

async function saveOrDownloadTextFile(filename, content, mimeType = "application/json") {
    // I Chrome/Edge åbner dette en rigtig Gem-dialog, så du kan overskrive filen direkte i data/-mappen
    if (window.showSaveFilePicker) {
        try {
            const handle = await window.showSaveFilePicker({
                suggestedName: filename,
                types: [{
                    description: "JSON / JS fil",
                    accept: { [mimeType]: [filename.endsWith(".js") ? ".js" : ".json"] }
                }]
            });
            const writable = await handle.createWritable();
            await writable.write(content);
            await writable.close();
            return true;
        } catch (err) {
            if (err && err.name === "AbortError") return false;
        }
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    return true;
}

// Eksporterer KUN vagtplanen (plan_efteraar.json / plan_foraar.json)
async function exportPlanJson(lockDraftFirst = true) {
    if (lockDraftFirst) {
        state.shifts.forEach(s => {
            if (!Array.isArray(s.locked)) s.locked = Array(s.reqHosts).fill(false);
            s.assigned.forEach((id, idx) => {
                if (id) {
                    s.locked[idx] = true;
                    if (s.isAutoDraft) s.isAutoDraft[idx] = false;
                }
            });
            (s.tripSlots || []).forEach(ts => {
                if (ts.teacherId) {
                    ts.locked = true;
                    ts.isAutoDraft = false;
                }
            });
        });
    }

    const payload = window.buildPlanPayload(state, lockDraftFirst);
    const jsonString = JSON.stringify(payload, null, 2) + "\n";
    const fullPath = getPlanPath();
    const filename = fullPath.split("/").pop();

    const saved = await saveOrDownloadTextFile(filename, jsonString, "application/json");
    if (!saved) return;

    hasLocalChanges = false;
    persistWrapper();
    setStatusBadge(`📌 Gemt (${filename})`, `Læg/overskriv ${fullPath.replace("./", "")} på hjemmesiden`);
    renderAll();
}

// Eksporterer KUN semesteropsætningen (efteraar.json / foraar.json)
async function exportSetupJson() {
    const rules = getEffectiveRules();
    const payload = window.buildSetupPayload(state, rules);
    const jsonString = JSON.stringify(payload, null, 2) + "\n";
    const fullPath = getSetupPath();
    const filename = fullPath.split("/").pop();

    const saved = await saveOrDownloadTextFile(filename, jsonString, "application/json");
    if (!saved) return;

    persistWrapper();
    setStatusBadge(`💾 Opsætning gemt (${filename})`, `Læg/overskriv ${fullPath.replace("./", "")} på hjemmesiden`);
    renderAll();
}

async function exportSettingsJsFile() {
    const updatedSettings = JSON.parse(JSON.stringify(window.APP_SETTINGS));
    const rules = getEffectiveRules();
    updatedSettings.semesters[currentSemester].rules = rules;
    updatedSettings.semesters[currentSemester].presetActivities = window.compactActivitiesForJson(state.activities, rules);

    const fileContent = `window.APP_SETTINGS = ${JSON.stringify(updatedSettings, null, 4)};\n`;
    await saveOrDownloadTextFile("settings.js", fileContent, "application/javascript");
}

function applyPlanJsonFromEditor() {
    try {
        const parsed = JSON.parse(document.getElementById("plan-json-editor").value);
        state.shifts.forEach(s => {
            s.assigned = Array(s.reqHosts).fill(null);
            s.locked = Array(s.reqHosts).fill(false);
            s.isAutoDraft = Array(s.reqHosts).fill(false);
            s.tripSlots = [];
        });
        applyLockedShiftsOverlay(state.shifts, parsed.lockedShifts || {}, parsed.lockedTripSlots || {}, state.activities);
        if (Array.isArray(parsed.acknowledgedFindings)) {
            state.acknowledgedFindings = parsed.acknowledgedFindings;
        }
        reconcileActivityTripSlots(state);
        saveState(true);
        alert("Vagtplan fra tekstfeltet er indlæst!");
    } catch (err) {
        alert("Fejl i plan-JSON: " + err.message);
    }
}

function applySetupJsonFromEditor() {
    try {
        const parsed = JSON.parse(document.getElementById("setup-json-editor").value);
        const list = Array.isArray(parsed) ? parsed : parsed.activities;
        if (!Array.isArray(list)) throw new Error("Forventede et objekt med 'activities': [...]");
        if (parsed.rules) state.rules = parsed.rules;
        state.activities = normalizeActivities(list, getEffectiveRules());
        reconcileActivityTripSlots(state);
        saveState(true);
        alert("Semesteropsætning (rejser & regler) er opdateret!");
    } catch (err) {
        alert("Fejl i opsætnings-JSON: " + err.message);
    }
}

function copyPlanJsonToClipboard() {
    navigator.clipboard.writeText(document.getElementById("plan-json-editor").value)
        .then(() => alert("Plan-JSON kopieret til udklipsholder!"));
}

function copySetupJsonToClipboard() {
    navigator.clipboard.writeText(document.getElementById("setup-json-editor").value)
        .then(() => alert("Opsætnings-JSON kopieret til udklipsholder!"));
}

function resetStorage() {
    const setupShort = getSetupPath().replace("./", "");
    const planShort = getPlanPath().replace("./", "");
    if (confirm(`Vil du nulstille din lokale arbejdskopi i browseren og genindlæse direkte fra "${setupShort}" + "${planShort}" og Google Sheets?`)) {
        localStorage.removeItem(getStorageKey(currentSemester));
        initApp();
    }
}

function populateMonthFilter() {
    const months = [...new Set(state.shifts.map(s => s.date.slice(0, 7)))];
    const el = document.getElementById("filter-month");
    if (el) {
        el.innerHTML = `<option value="all">Alle måneder</option>` +
            months.map(m => `<option value="${m}">${m}</option>`).join("");
    }
}

function switchTab(tabName) {
    document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === tabName));
    document.querySelectorAll(".tab-content").forEach(s => s.classList.toggle("active", s.id === `tab-${tabName}`));
}

function jumpToShiftDate(dateStr) {
    switchTab("schedule");
    const monthFilter = document.getElementById("filter-month");
    const statusFilter = document.getElementById("filter-status");
    let needRerender = false;

    if (monthFilter && monthFilter.value !== "all" && !dateStr.startsWith(monthFilter.value)) {
        monthFilter.value = "all";
        needRerender = true;
    }
    if (statusFilter && statusFilter.value !== "all") {
        statusFilter.value = "all";
        needRerender = true;
    }
    if (needRerender) renderAll();

    const row = document.querySelector(`#schedule-body tr[data-date="${dateStr}"]`);
    if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.remove("row-flash");
        void row.offsetWidth;
        row.classList.add("row-flash");
    }
}

window.addEventListener("DOMContentLoaded", initApp);
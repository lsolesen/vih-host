// ============================================================================
// INDSTILLINGER TIL AUTO-FORDELING (Justér værdierne her for at teste)
// ============================================================================
const PLANNER_TUNING = {
    // 1. Lige startprioritet & hurtig opstart for ALLE
    equalInitialPriority: true,    // Alle starter på 0% fremdrift (deltid må ikke skubbes bagud i januar)
    maxStartDelayDays: 10,         // Maks. dage fra første ledige skoledag til 1. skolevagt
    startDelayQuadraticWeight: 22, // Kvadratisk straf ved sen opstart (sikrer at ingen starter i februar!)
    maxEndGapDays: 16,             // Maks. dage fra sidste vagt til slutningen af semestret

    // 2. Faste grænser for hverdag/weekend & hvile-regler (UROKKELIGE)
    strictWeekendCaps: true,       // Særligt for weekender: Må aldrig gå over weekend-norm (nedrundet)
    typeOverCapPenalty: 6500,      // Hård straf hvis dagsvagter/total går over norm
    consecutiveDaysPenalty: 12000, // Absolut mur mod 2 dage i træk uden for fre-søn (fx tors+fre eller søn+man)
    minRestViolationPenalty: 3200, // Hård straf pr. manglende hviledag under minimumspausen (5 dage)

    // 3. Weekend-logik
    threeDayWeekendPenalty: 9500,  // Hård straf hvis en lærer får fre+lør+søn i samme weekend
    weekendAdjPenalty: 5200,       // Hård straf for hverdag tæt på weekendvagt (fx torsdag før fre/lør eller mandag efter søn)
    splitWeekendPenalty: 3500,     // Straf for Fre+Søn på almindelige weekender (hvor kun 1 vært kræves)
    weekendPairBonus: 550,         // Bonus for at holde Fre+Lør eller Lør+Søn samlet
    themeSplitBonus: 1150,         // Bonus for at tage Fre+Søn på en Temaweekend (holder det på 3 lærere)

    // 4. Spredning mellem vagter & hen over månederne
    idealGapFactorPass1: 0.85,     // Hvor tæt på ideal-afstanden runde 1 kræver
    idealGapFactorPass2: 0.65,     // Lempet afstandskrav i runde 2
    shortGapPenaltyWeight: 50,     // Kvadratisk straf når afstanden er kortere end ideal
    monthlyClusterPenalty: 480,    // Straf for for mange vagter i samme måned

    // 5. Fuldtid (100%) i mål til sidst – og INGEN må mangle 2 vagter
    fullTimeDeficitWeight: 2.60,   // Høj vægt så 100%-stillinger fyldes op på den sidste vagt
    partTimeDeficitWeight: 0.60,   // Lavere vægt på 1. manglende vagt for deltid (<100%)
    twoUnderTotalPenalty: 4200,    // Kæmpe straf hvis NOGEN lærer mangler 2+ vagter samlet
    twoUnderWeekendPenalty: 3400,  // Kæmpe straf hvis en lærer mangler 2+ weekendvagter (fx 4/6)
    twoUnderDayPenalty: 2600,      // Hård straf hvis en lærer mangler 2+ hverdagsvagter
    fairnessSpreadWeight: 450,     // Udligner opfyldelsesgrad på tværs af lærere

    // 6. Ønsker ('o'), 1. weekend-prioritet og fredage + weekendbalance
    protectGrantedWishes: true,    // Beskytter opfyldte 'o'-ønsker
    wishYesBonus: 360,             // Bonus ved placering af et 'o'-ønske
    wishSwapBonus: 400,            // Værdi af et opfyldt 'o'-ønske i bytte-optimeringen
    firstWeekendWishBonus: 950,    // Ekstra høj prioritet til lærere der har ønsket ('o') semestrets 1. weekend
    fridayBalanceWeight: 420,      // Vægt for at ramme kvote-målet for fredage
    wkndPlusFriBalanceWeight: 620, // Vægt for samlet (weekenddage + fredage) efter kvote
    heavyAWeekendPenalty: 120,     // Straf pr. 'a'-weekend så de fordeles jævnt
    swapOptimizationRounds: 140    // Antal bytte-runder til sidst
};

window.HostPlanner = {
    tuning: PLANNER_TUNING,
    _dayNumCache: new Map(),

    getDayNum(dStr) {
        if (!dStr) return NaN;
        let v = this._dayNumCache.get(dStr);
        if (v === undefined) {
            const p = dStr.split("-");
            v = Math.floor(Date.UTC(+p[0], (+p[1] || 1) - 1, +p[2] || 1) / 86400000);
            this._dayNumCache.set(dStr, v);
        }
        return v;
    },

    getDow(dStr) {
        const dn = this.getDayNum(dStr);
        if (isNaN(dn)) return -1;
        return (((dn % 7) + 7) % 7 + 4) % 7; // 0 = søn, 1 = man, ..., 5 = fre, 6 = lør
    },

    getWeekendKey(dStr) {
        const dn = this.getDayNum(dStr);
        if (isNaN(dn)) return null;
        const dow = (((dn % 7) + 7) % 7 + 4) % 7;
        if (dow === 5) return dn;     // Fredag
        if (dow === 6) return dn - 1; // Lørdag
        if (dow === 0) return dn - 2; // Søndag
        return null;
    },

    getFirstWeekendKey(state) {
        const shifts = state.shifts || [];
        for (let i = 0; i < shifts.length; i++) {
            const s = shifts[i];
            if (this.getEffectiveReqHosts(state, s) <= 0) continue;
            const wk = this.getWeekendKey(s.date);
            if (wk !== null) return wk;
        }
        return null;
    },

    parseLocalDate(dStr) {
        if (!dStr) return new Date(NaN);
        const [y, m, d] = dStr.split("-").map(Number);
        return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
    },

    diffDays(d1, d2) {
        return this.getDayNum(d1) - this.getDayNum(d2);
    },

    isFridayDate(shift) {
        if (!shift || !shift.date) return false;
        if (typeof shift.isFriday === "boolean") return shift.isFriday;
        const wDayStr = (shift.weekday || "").toLowerCase();
        if (wDayStr.startsWith("fre") || wDayStr.startsWith("fri")) return true;
        return this.getDow(shift.date) === 5;
    },

    isNoSchoolHostDay(state, dateStr) {
        return (state.activities || []).some(a =>
            a.type === "school_trip" && a.noSchoolHosts && dateStr >= a.start && dateStr < a.end
        );
    },

    getEffectiveReqHosts(state, shift) {
        return this.isNoSchoolHostDay(state, shift.date) ? 0 : shift.reqHosts;
    },

    getShiftHours(shift, rules) {
        const overrides = window.APP_SETTINGS.eventHoursOverrides || {};
        for (const [kw, customHrs] of Object.entries(overrides)) {
            if (shift.event && shift.event.toLowerCase().includes(kw.toLowerCase())) {
                return customHrs;
            }
        }
        return shift.isWeekend ? rules.weekendHours : rules.weekdayHours;
    },

    isConsecutiveWeekendAllowed(d1, d2) {
        const wk1 = this.getWeekendKey(d1);
        const wk2 = this.getWeekendKey(d2);
        return wk1 !== null && wk1 === wk2 && d1 !== d2;
    },

    isAdjacentWeekdayToWeekend(d1, d2) {
        const n1 = this.getDayNum(d1), n2 = this.getDayNum(d2);
        const daysDiff = Math.abs(n2 - n1);
        if (daysDiff === 0 || daysDiff > 5) return false;
        if (this.isConsecutiveWeekendAllowed(d1, d2)) return false;

        const dow1 = (((n1 % 7) + 7) % 7 + 4) % 7;
        const dow2 = (((n2 % 7) + 7) % 7 + 4) % 7;
        const isWknd1 = (dow1 === 0 || dow1 === 6);
        const isWknd2 = (dow2 === 0 || dow2 === 6);

        if (isWknd1 !== isWknd2) {
            const wkndNum = isWknd1 ? n1 : n2;
            const wdayNum = isWknd1 ? n2 : n1;
            const wdayDow = isWknd1 ? dow2 : dow1;
            if (wdayDow === 5) return false;
            const signedDiff = wdayNum - wkndNum;
            return (signedDiff >= -5 && signedDiff <= -2) || (signedDiff >= 1 && signedDiff <= 4);
        }

        return false;
    },

    wouldCreateTightCluster(assignedDatesList, candidateDate) {
        const len = assignedDatesList.length;
        if (len < 2) return false;

        const allDates = new Array(len + 1);
        for (let i = 0; i < len; i++) allDates[i] = assignedDatesList[i].date;
        allDates[len] = candidateDate;
        allDates.sort();

        const blocks = [];
        for (let i = 0; i < allDates.length; i++) {
            const d = allDates[i];
            if (blocks.length === 0) {
                blocks.push({ start: d, end: d });
            } else {
                const prev = blocks[blocks.length - 1];
                if (this.isConsecutiveWeekendAllowed(prev.end, d) || this.isConsecutiveWeekendAllowed(prev.start, d)) {
                    prev.end = d;
                } else {
                    blocks.push({ start: d, end: d });
                }
            }
        }

        for (let i = 0; i + 2 < blocks.length; i++) {
            if (this.diffDays(blocks[i + 2].start, blocks[i].end) <= 14) return true;
        }
        return false;
    },

    getTeacherAvailabilityProfile(teacher, state, rules = {}) {
        const shifts = state.shifts || [];
        const maxDay = Math.floor((teacher.targetDay || 0) + 0.05);
        const maxWknd = Math.floor((teacher.targetWeekend || 0) + 0.05);

        if (shifts.length === 0 || teacher.targetTotal <= 0) {
            return {
                totalActiveSchoolDays: 0,
                availableSchoolDays: 0,
                availableWeekendDays: 0,
                availabilityRatio: 1,
                firstAvailDate: null,
                lastAvailDate: null,
                wishYesCount: 0,
                plannerTargetTotal: teacher.targetTotal,
                plannerTargetDay: teacher.targetDay,
                plannerTargetWeekend: teacher.targetWeekend,
                maxTotAllowed: maxDay + maxWknd,
                maxDayAllowed: maxDay,
                maxWkndAllowed: maxWknd,
                idealGap: 10
            };
        }

        const map = window.APP_SETTINGS?.csvMapping || { wishNo: ["x"], wishYes: ["o"] };
        const defaultBuf = rules.defaultTripBufferDays ?? 7;
        const tId = teacher.id;

        let totalActiveSchoolDays = 0;
        let availableSchoolDays = 0;
        let availableWeekendDays = 0;
        let firstAvailDate = null;
        let lastAvailDate = null;
        let wishYesCount = 0;
        let tripCreditsCount = 0;

        (state.activities || []).forEach(act => {
            const cr = (act.credits || []).find(c => c.teacher === tId);
            if (cr) {
                tripCreditsCount += (cr.tripWeekendHosts || 0) + (cr.tripDayHosts || 0) + (cr.eventHosts || 0);
            }
        });

        for (let i = 0; i < shifts.length; i++) {
            const s = shifts[i];
            if (this.getEffectiveReqHosts(state, s) <= 0) continue;
            totalActiveSchoolDays++;

            const wish = s.wishes?.[tId] || "";
            if (map.wishYes.includes(wish)) wishYesCount++;
            if (map.wishNo.some(w => wish.includes(w))) continue;

            let blockedByTrip = false;
            for (const act of (state.activities || [])) {
                if (!(act.credits || []).some(c => c.teacher === tId)) continue;
                const buf = parseInt(act.bufferDays ?? defaultBuf, 10) || 0;
                if (s.date >= act.start && s.date <= act.end) {
                    blockedByTrip = true;
                    break;
                }
                const before = this.diffDays(act.start, s.date);
                const after = this.diffDays(s.date, act.end);
                if ((before > 0 && before <= buf) || (after > 0 && after <= buf)) {
                    blockedByTrip = true;
                    break;
                }
            }

            if (!blockedByTrip) {
                availableSchoolDays++;
                if (s.isWeekend) availableWeekendDays++;
                if (!firstAvailDate) firstAvailDate = s.date;
                lastAvailDate = s.date;
            }
        }

        const availabilityRatio = totalActiveSchoolDays > 0
            ? (availableSchoolDays / totalActiveSchoolDays)
            : 1;

        const maxTotAllowed = maxDay + maxWknd;
        const schoolShiftsNeeded = Math.max(1, maxTotAllowed - tripCreditsCount);
        const estBlocks = Math.max(1, schoolShiftsNeeded - maxWknd * 0.25);
        const rawIdeal = Math.round(availableSchoolDays / estBlocks);
        const idealGap = Math.max(6, Math.min(20, rawIdeal));

        return {
            totalActiveSchoolDays,
            availableSchoolDays,
            availableWeekendDays,
            availabilityRatio,
            firstAvailDate,
            lastAvailDate,
            wishYesCount,
            plannerTargetTotal: teacher.targetTotal,
            plannerTargetDay: teacher.targetDay,
            plannerTargetWeekend: teacher.targetWeekend,
            maxTotAllowed,
            maxDayAllowed: maxDay,
            maxWkndAllowed: maxWknd,
            idealGap
        };
    },

    getIdealGapForTeacher(teacher, state, rules = {}) {
        return this.getTeacherAvailabilityProfile(teacher, state, rules).idealGap;
    },

    getActivityProgress(state, act) {
        const progress = {};
        const tripShifts = state.shifts.filter(s => s.date >= act.start && s.date <= act.end);

        (act.credits || []).forEach(cr => {
            const tId = cr.teacher;
            let assignedWknd = 0;
            let assignedDay = 0;
            let lockedCount = 0;

            tripShifts.forEach(s => {
                const effReq = this.getEffectiveReqHosts(state, s);
                for (let i = 0; i < effReq; i++) {
                    if (s.assigned[i] === tId) {
                        if (s.isWeekend) assignedWknd++;
                        else assignedDay++;
                        if (s.locked?.[i]) lockedCount++;
                    }
                }
                (s.tripSlots || []).forEach(ts => {
                    if (ts.teacherId === tId) {
                        const isWknd = act.type === "event_host"
                            ? s.isWeekend
                            : (typeof ts.isWeekendCredit === "boolean" ? ts.isWeekendCredit : s.isWeekend);
                        if (isWknd) assignedWknd++;
                        else assignedDay++;
                        if (ts.locked) lockedCount++;
                    }
                });
            });

            let reqWknd = Math.round(cr.tripWeekendHosts || 0);
            let reqDay = Math.round(cr.tripDayHosts || 0);
            const legacyEvt = Math.round(cr.eventHosts || 0);
            if (legacyEvt > 0 && reqWknd === 0 && reqDay === 0) {
                const hasWknd = tripShifts.some(s => s.isWeekend);
                const hasWday = tripShifts.some(s => !s.isWeekend);
                if (hasWknd && !hasWday) reqWknd = legacyEvt;
                else reqDay = legacyEvt;
            }

            progress[tId] = {
                reqWknd,
                reqDay,
                reqTotal: reqWknd + reqDay,
                assignedWknd,
                assignedDay,
                assignedTotal: assignedWknd + assignedDay,
                remWknd: Math.max(0, reqWknd - assignedWknd),
                remDay: Math.max(0, reqDay - assignedDay),
                remTotal: Math.max(0, (reqWknd + reqDay) - (assignedWknd + assignedDay)),
                lockedCount
            };
        });

        return progress;
    },

    computeStats(state, rules) {
        const stats = {};
        const map = window.APP_SETTINGS?.csvMapping || { wishYes: ["o"] };
        const totalQuota = state.teachers.reduce((sum, t) => sum + (t.quota || 0), 0);
        let totalFridaySlots = 0;
        let totalWeekendSlots = 0;

        state.shifts.forEach(s => {
            const effReq = this.getEffectiveReqHosts(state, s);
            const isFri = this.isFridayDate(s);
            if (effReq > 0) {
                if (isFri) totalFridaySlots += effReq;
                if (s.isWeekend) totalWeekendSlots += effReq;
            }
            (s.tripSlots || []).forEach(ts => {
                if (isFri) totalFridaySlots += 1;
                const countsAsWknd = typeof ts.isWeekendCredit === "boolean" ? ts.isWeekendCredit : s.isWeekend;
                if (countsAsWknd) totalWeekendSlots += 1;
            });
        });

        const totalWkndPlusFriSlots = totalWeekendSlots + totalFridaySlots;

        state.teachers.forEach(t => {
            const share = totalQuota > 0 ? (t.quota / totalQuota) : 0;
            const targetFridays = Math.round((share * totalFridaySlots) * 10) / 10;
            const targetWkndPlusFri = Math.round((share * totalWkndPlusFriSlots) * 10) / 10;

            stats[t.id] = {
                dayShifts: 0,
                weekendShifts: 0,
                fridayShifts: 0,
                targetFridays,
                targetWkndPlusFri,
                wishYesTotal: 0,
                wishYesGranted: 0,
                wishYesGrantedDates: [],
                categoryCounts: { r: 0, a: 0, "å": 0 },
                wkndCategoryCounts: { r: 0, a: 0, "å": 0 },
                tripWeekendShifts: 0,
                tripDayShifts: 0,
                eventShifts: 0,
                totalShifts: 0,
                hours: 0,
                assignedDates: [],
                timelineItems: [],
                removalSuggestion: null
            };
        });

        state.shifts.forEach(s => {
            const isFri = this.isFridayDate(s);
            const baseHrs = this.getShiftHours(s, rules);
            const effReq = this.getEffectiveReqHosts(state, s);

            if (effReq > 0 && s.wishes) {
                state.teachers.forEach(t => {
                    const w = s.wishes[t.id] || "";
                    if (map.wishYes.includes(w)) {
                        stats[t.id].wishYesTotal += 1;
                    }
                });
            }

            if (effReq > 0) {
                for (let slotIdx = 0; slotIdx < effReq; slotIdx++) {
                    const id = s.assigned[slotIdx];
                    if (id && stats[id]) {
                        const matchingAct = (state.activities || []).find(act =>
                            s.date >= act.start && s.date <= act.end &&
                            (act.credits || []).some(c => c.teacher === id)
                        );
                        const wishedYes = map.wishYes.includes(s.wishes?.[id] || "");

                        stats[id].totalShifts += 1;
                        stats[id].hours += baseHrs;
                        if (isFri) stats[id].fridayShifts += 1;
                        if (wishedYes) {
                            stats[id].wishYesGranted += 1;
                            stats[id].wishYesGrantedDates.push(`${s.date} (${s.weekday})`);
                        }
                        if (s.category) {
                            stats[id].categoryCounts[s.category] = (stats[id].categoryCounts[s.category] || 0) + 1;
                            if (s.isWeekend) {
                                stats[id].wkndCategoryCounts[s.category] = (stats[id].wkndCategoryCounts[s.category] || 0) + 1;
                            }
                        }

                        stats[id].assignedDates.push({
                            shiftId: s.id,
                            slotIndex: slotIdx,
                            isTripSlot: false,
                            date: s.date,
                            week: s.week,
                            weekday: s.weekday,
                            isWeekend: s.isWeekend,
                            isFriday: isFri,
                            category: s.category || "",
                            isLocked: Boolean(s.locked?.[slotIdx]),
                            wishedYes,
                            event: s.event
                        });

                        if (matchingAct) {
                            if (matchingAct.type === "event_host") stats[id].eventShifts += 1;
                            else if (s.isWeekend) stats[id].tripWeekendShifts += 1;
                            else stats[id].tripDayShifts += 1;
                        }

                        if (s.isWeekend) stats[id].weekendShifts += 1;
                        else stats[id].dayShifts += 1;

                        stats[id].timelineItems.push({
                            date: s.date,
                            type: matchingAct ? "special" : (s.isWeekend ? "wknd" : "day"),
                            label: `Uge ${s.week} · ${s.date}${wishedYes ? " ⭐ Ønsket" : ""} (${matchingAct ? matchingAct.title : (s.isWeekend ? "Weekend" : "Dagsvært")}${s.category ? " [" + s.category + "]" : ""}${s.event ? ": " + s.event : ""})`
                        });
                    }
                }
            }

            (s.tripSlots || []).forEach((ts, tIdx) => {
                const id = ts.teacherId;
                if (!id || !stats[id]) return;

                const act = (state.activities || []).find(a => a.id === ts.activityId)
                    || (state.activities || []).find(a => s.date >= a.start && s.date <= a.end && (a.credits || []).some(c => c.teacher === id));

                const countsAsWknd = act?.type === "event_host"
                    ? s.isWeekend
                    : (typeof ts.isWeekendCredit === "boolean" ? ts.isWeekendCredit : s.isWeekend);
                const hrs = act?.type === "event_host"
                    ? (countsAsWknd ? rules.weekendHours : rules.weekdayHours)
                    : (countsAsWknd ? rules.tripHostHours : rules.weekdayHours);

                stats[id].totalShifts += 1;
                stats[id].hours += hrs;
                if (isFri) stats[id].fridayShifts += 1;

                if (act?.type === "event_host") stats[id].eventShifts += 1;
                else if (countsAsWknd) stats[id].tripWeekendShifts += 1;
                else stats[id].tripDayShifts += 1;

                if (countsAsWknd) stats[id].weekendShifts += 1;
                else stats[id].dayShifts += 1;

                stats[id].assignedDates.push({
                    shiftId: s.id,
                    slotIndex: tIdx,
                    isTripSlot: true,
                    date: s.date,
                    week: s.week,
                    weekday: s.weekday,
                    isWeekend: countsAsWknd,
                    isFriday: isFri,
                    category: s.category || "",
                    isLocked: Boolean(ts.locked),
                    wishedYes: map.wishYes.includes(s.wishes?.[id] || ""),
                    event: act?.title || "Rejsevært"
                });

                stats[id].timelineItems.push({
                    date: s.date,
                    type: "special",
                    label: `Uge ${s.week} · ${s.date} (${act?.title || "Rejsevært"} – ${countsAsWknd ? "Weekend" : "Hverdag"})`
                });
            });
        });

        state.teachers.forEach(t => {
            const st = stats[t.id];
            const effTargetTot = Math.floor((t.targetDay || 0) + 0.05) + Math.floor((t.targetWeekend || 0) + 0.05);
            const overBy = Math.round((st.totalShifts - effTargetTot) * 10) / 10;
            if (overBy >= 0.9) {
                const tooManyWknd = st.weekendShifts > Math.floor((t.targetWeekend || 0) + 0.05);
                const removable = st.assignedDates
                    .filter(item => !item.isLocked && !item.isTripSlot)
                    .map(item => {
                        let keepScore = 0;
                        if (item.wishedYes) keepScore += 500;
                        if (tooManyWknd && item.isWeekend) keepScore -= 200;
                        if (!tooManyWknd && !item.isWeekend) keepScore -= 150;

                        let minDist = 999;
                        st.assignedDates.forEach(other => {
                            if (other.date !== item.date) {
                                const d = Math.abs(this.diffDays(other.date, item.date));
                                if (d < minDist) minDist = d;
                            }
                        });
                        keepScore += Math.min(minDist, 30);
                        return { ...item, keepScore, minDist };
                    })
                    .sort((a, b) => a.keepScore - b.keepScore);

                st.removalSuggestion = {
                    overBy,
                    bestToRemove: removable.length > 0 ? removable[0] : null
                };
            }
        });

        return stats;
    },

    distributeTripHosts(state, rules, onlyActivityId = null) {
        const nextState = JSON.parse(JSON.stringify(state));
        const targetActivities = (nextState.activities || []).filter(act =>
            act.type !== "absence" && (!onlyActivityId || act.id === onlyActivityId)
        );
        const targetIds = new Set(targetActivities.map(a => a.id));

        nextState.shifts.forEach(s => {
            if (!Array.isArray(s.tripSlots)) s.tripSlots = [];
            s.tripSlots = s.tripSlots.filter(ts => ts.locked || !targetIds.has(ts.activityId));
        });

        targetActivities.forEach(act => {
            const tripShifts = nextState.shifts.filter(s => s.date >= act.start && s.date <= act.end);
            if (tripShifts.length === 0) return;

            const wkndDays = tripShifts.filter(s => s.isWeekend);
            const nonReturnDays = tripShifts.filter(s => !s.isWeekend && (act.start === act.end || s.date < act.end));
            const allWeekdays = tripShifts.filter(s => !s.isWeekend);
            const weekdayPool = nonReturnDays.length > 0 ? nonReturnDays : (allWeekdays.length > 0 ? allWeekdays : tripShifts);
            const weekendPool = wkndDays.length > 0 ? wkndDays : weekdayPool;

            const progress = this.getActivityProgress(nextState, act);

            const participants = (act.credits || [])
                .map(cr => ({ cr, prog: progress[cr.teacher] }))
                .filter(p => p.prog && p.prog.remTotal > 0)
                .sort((a, b) => b.prog.remTotal - a.prog.remTotal);

            const pickBestDayForTeacher = (pool, teacherId, isWeekendCredit) => {
                const scored = pool.map(dayShift => {
                    const alreadyToday = (dayShift.assigned || []).includes(teacherId)
                        || (dayShift.tripSlots || []).some(ts => ts.teacherId === teacherId);
                    if (alreadyToday) return { dayShift, score: -99999 };

                    let score = 0;
                    const wish = dayShift.wishes?.[teacherId] || "";
                    if (wish === "o") score += 300;
                    if (wish === "x") score -= 900;

                    const loadOnDay = (dayShift.tripSlots || []).length;
                    score -= loadOnDay * 140;

                    tripShifts.forEach(other => {
                        if (other.id === dayShift.id) return;
                        const hasOther = (other.assigned || []).includes(teacherId)
                            || (other.tripSlots || []).some(ts => ts.teacherId === teacherId);
                        if (hasOther) {
                            const dist = Math.abs(this.diffDays(other.date, dayShift.date));
                            if (dist === 1 && !this.isConsecutiveWeekendAllowed(other.date, dayShift.date)) {
                                score -= 280;
                            } else if (this.isConsecutiveWeekendAllowed(other.date, dayShift.date)) {
                                score += 60;
                            }
                        }
                    });

                    return { dayShift, score };
                }).sort((a, b) => b.score - a.score);

                if (scored.length > 0 && scored[0].score > -50000) {
                    const chosen = scored[0].dayShift;
                    if (!Array.isArray(chosen.tripSlots)) chosen.tripSlots = [];
                    chosen.tripSlots.push({
                        teacherId,
                        activityId: act.id,
                        isWeekendCredit,
                        locked: false,
                        isAutoDraft: true
                    });
                    return true;
                }
                return false;
            };

            participants.forEach(({ cr, prog }) => {
                for (let k = 0; k < prog.remWknd; k++) {
                    if (!pickBestDayForTeacher(weekendPool, cr.teacher, true)) {
                        pickBestDayForTeacher(tripShifts, cr.teacher, true);
                    }
                }
            });

            participants.forEach(({ cr, prog }) => {
                for (let k = 0; k < prog.remDay; k++) {
                    if (!pickBestDayForTeacher(weekdayPool, cr.teacher, false)) {
                        pickBestDayForTeacher(tripShifts, cr.teacher, false);
                    }
                }
            });
        });

        return nextState;
    },

    isShiftInThemeWeekend(state, shift) {
        const effReq = this.getEffectiveReqHosts(state, shift);
        if (effReq >= 2) return true;
        const wk = this.getWeekendKey(shift.date);
        if (wk === null) return false;
        const shifts = state.shifts || [];
        for (let i = 0; i < shifts.length; i++) {
            const s = shifts[i];
            if (this.getWeekendKey(s.date) === wk && this.getEffectiveReqHosts(state, s) >= 2) {
                return true;
            }
        }
        return false;
    },

    evaluateCandidate(teacher, shift, state, stats, rules, excludeShiftIds = [], profileOverride = null, baselineStats = null) {
        const cfg = this.tuning;
        const tId = teacher.id;
        const map = window.APP_SETTINGS.csvMapping;
        const wish = shift.wishes?.[tId] || "";
        const isNo = map.wishNo.some(w => wish.includes(w));
        const isYes = map.wishYes.some(w => wish === w);
        const st = stats[tId];
        const isFri = this.isFridayDate(shift);
        const prof = profileOverride || this.getTeacherAvailabilityProfile(teacher, state, rules);
        const idealGap = prof.idealGap;
        const targetTot = prof.maxTotAllowed;

        let remainingRatio = targetTot > 0 ? Math.max(0, 1 - (st.totalShifts / targetTot)) : 0;
        let typeRemainingRatio = 0;

        if (cfg.equalInitialPriority && baselineStats && baselineStats[tId]) {
            const baseSt = baselineStats[tId];
            const schoolTotNeeded = Math.max(0.5, targetTot - baseSt.totalShifts);
            const schoolTotPlaced = Math.max(0, st.totalShifts - baseSt.totalShifts);
            remainingRatio = Math.max(0, 1 - (schoolTotPlaced / schoolTotNeeded));

            if (shift.isWeekend) {
                const wkndNeeded = Math.max(0.5, prof.maxWkndAllowed - baseSt.weekendShifts);
                const wkndPlaced = Math.max(0, st.weekendShifts - baseSt.weekendShifts);
                typeRemainingRatio = Math.max(0, 1 - (wkndPlaced / wkndNeeded));
            } else {
                const dayNeeded = Math.max(0.5, prof.maxDayAllowed - baseSt.dayShifts);
                const dayPlaced = Math.max(0, st.dayShifts - baseSt.dayShifts);
                typeRemainingRatio = Math.max(0, 1 - (dayPlaced / dayNeeded));
            }
        } else {
            const missingType = shift.isWeekend ? (prof.maxWkndAllowed - st.weekendShifts) : (prof.maxDayAllowed - st.dayShifts);
            const targetType = shift.isWeekend ? prof.maxWkndAllowed : prof.maxDayAllowed;
            typeRemainingRatio = targetType > 0 ? Math.max(0, missingType / targetType) : 0;
        }

        let activityNote = null;
        for (const act of (state.activities || [])) {
            const isParticipant = (act.credits || []).some(c => c.teacher === tId);
            if (!isParticipant) continue;

            if (shift.date >= act.start && shift.date <= act.end) {
                activityNote = { type: "trip", label: `🧳 På ${act.title}` };
                break;
            }
            const buf = parseInt(act.bufferDays ?? rules.defaultTripBufferDays, 10) || 0;
            if (buf > 0) {
                const before = this.diffDays(act.start, shift.date);
                const after = this.diffDays(shift.date, act.end);
                if ((before > 0 && before <= buf) || (after > 0 && after <= buf)) {
                    activityNote = { type: "buffer", label: `⏳ Hvile-buffer (${act.title})` };
                }
            }
        }

        let minDistance = 999;
        let consecutiveConflict = false;
        let weekendAdjConflict = false;
        let hasSameWeekendShift = false;
        let sameWeekendCount = 0;
        let sameMonthOtherShifts = 0;
        let nearbyShiftsWindow = 0;
        let earliestSchoolDate = null;
        let wkndDistToThis = null;

        const candidateWkndKey = this.getWeekendKey(shift.date);
        const candidateMonth = shift.date.slice(0, 7);
        const effReqCurrent = this.getEffectiveReqHosts(state, shift);
        const isThemeWeekend = candidateWkndKey !== null && (shift._isThemeWknd ?? this.isShiftInThemeWeekend(state, shift));
        const isFirstWeekend = candidateWkndKey !== null && Boolean(shift._isFirstWknd ?? (candidateWkndKey === this.getFirstWeekendKey(state)));

        for (let i = 0; i < st.assignedDates.length; i++) {
            const item = st.assignedDates[i];
            if (item.shiftId === shift.id || excludeShiftIds.includes(item.shiftId)) continue;
            if (!item.isTripSlot && (!earliestSchoolDate || item.date < earliestSchoolDate)) {
                earliestSchoolDate = item.date;
            }

            const d = Math.abs(this.diffDays(item.date, shift.date));
            const itemWkndKey = this.getWeekendKey(item.date);
            const sameWknd = candidateWkndKey !== null && candidateWkndKey === itemWkndKey && item.date !== shift.date;

            if (sameWknd) {
                hasSameWeekendShift = true;
                sameWeekendCount++;
                wkndDistToThis = d;
            } else {
                if (d < minDistance) minDistance = d;
                if (d === 1) consecutiveConflict = true;
                if (d <= idealGap * 1.4) nearbyShiftsWindow++;
                if (!item.isTripSlot && item.date.startsWith(candidateMonth)) {
                    sameMonthOtherShifts++;
                }
            }

            if (this.isAdjacentWeekdayToWeekend(item.date, shift.date)) {
                weekendAdjConflict = true;
            }
        }

        const threeDayWeekendConflict = candidateWkndKey !== null && (sameWeekendCount + 1) >= 3;

        let splitWeekendPenalty = false;
        let isThemeSplitPair = false;
        if (hasSameWeekendShift && !threeDayWeekendConflict && wkndDistToThis === 2) {
            if (isThemeWeekend) isThemeSplitPair = true;
            else splitWeekendPenalty = true;
        }

        const alreadyOnSameDay = shift.assigned
            .slice(0, effReqCurrent)
            .some((id, idx) => id === tId && !excludeShiftIds.includes(shift.id + ":" + idx))
            || (shift.assigned.slice(0, effReqCurrent).includes(tId) && !excludeShiftIds.includes(shift.id))
            || (shift.tripSlots || []).some(ts => ts.teacherId === tId);

        const tooClose = minDistance < rules.minRestDaysBetweenShifts;
        const tightCluster = this.wouldCreateTightCluster(st.assignedDates.filter(x => !excludeShiftIds.includes(x.shiftId)), shift.date);

        const targetFridays = st.targetFridays ?? 0;
        const targetWkndPlusFri = st.targetWkndPlusFri ?? 0;
        const currentWkndPlusFri = st.weekendShifts + st.fridayShifts;

        const wouldGoOver = (st.totalShifts + 1) > prof.maxTotAllowed;
        const wouldExceedDay = !shift.isWeekend && (st.dayShifts + 1) > prof.maxDayAllowed;
        const wouldExceedWknd = shift.isWeekend && (st.weekendShifts + 1) > prof.maxWkndAllowed;
        const wouldExceedFridays = isFri && !(isFirstWeekend && isYes) && (st.fridayShifts + 1) > Math.ceil(targetFridays + 0.15);
        const wouldExceedWkndPlusFri = (shift.isWeekend || isFri) && !(isFirstWeekend && isYes) && (currentWkndPlusFri + 1) > Math.ceil(targetWkndPlusFri + 0.25);

        let score = 0;
        if (isNo) score -= 5000;
        if (alreadyOnSameDay) score -= 4000;
        if (cfg.strictWeekendCaps && wouldExceedWknd) score -= (cfg.typeOverCapPenalty || 6500);
        if (wouldExceedDay) score -= 4200;
        if (wouldGoOver) score -= 4500;
        if (threeDayWeekendConflict) score -= (cfg.threeDayWeekendPenalty || 9500);
        if (splitWeekendPenalty) score -= (cfg.splitWeekendPenalty || 3500);
        if (activityNote) score -= (activityNote.type === "trip" ? 4500 : 2200);
        if (consecutiveConflict) score -= (cfg.consecutiveDaysPenalty || 12000);
        if (weekendAdjConflict) score -= (cfg.weekendAdjPenalty || 5200);
        if (tooClose) score -= 3500;
        if (tightCluster) score -= 650;

        if (minDistance < idealGap) {
            const shortfall = idealGap - minDistance;
            score -= shortfall * shortfall * cfg.shortGapPenaltyWeight;
        }
        score -= nearbyShiftsWindow * 210;

        const maxPerMonth = teacher.quota >= 0.9 ? 2 : 1;
        if (!hasSameWeekendShift && sameMonthOtherShifts >= maxPerMonth) {
            score -= (sameMonthOtherShifts - maxPerMonth + 1) * (cfg.monthlyClusterPenalty || 480);
        }

        if (prof.firstAvailDate) {
            const distFromStart = this.diffDays(shift.date, prof.firstAvailDate);
            const hasEarlySchoolShift = earliestSchoolDate && this.diffDays(earliestSchoolDate, prof.firstAvailDate) <= cfg.maxStartDelayDays;
            if (!hasEarlySchoolShift && distFromStart >= 0 && distFromStart <= cfg.maxStartDelayDays + 4) {
                score += 620;
            }
        }

        if (isYes) {
            const rarityBoost = prof.wishYesCount <= 3 ? 250 : 0;
            const effectiveWishBonus = prof.wishYesCount > 12 ? 120 : cfg.wishYesBonus;
            score += effectiveWishBonus + rarityBoost;
            if (isFirstWeekend) {
                score += (cfg.firstWeekendWishBonus || 950);
            }
        }

        if (hasSameWeekendShift && !threeDayWeekendConflict && !consecutiveConflict && !tooClose && !weekendAdjConflict) {
            if (isThemeSplitPair) {
                score += (cfg.themeSplitBonus || 1150);
            } else if (wkndDistToThis === 1) {
                score += (cfg.weekendPairBonus || 550);
            }
        }

        const missingTotNow = targetTot - st.totalShifts;
        const endGameBoost = missingTotNow <= 1.5 ? (teacher.quota >= 1.0 ? 1.35 : 0.70) : 1.0;
        score += remainingRatio * 780 * endGameBoost;
        score += typeRemainingRatio * 520 * endGameBoost;

        const missingWkndNow = prof.maxWkndAllowed - st.weekendShifts;
        if (shift.isWeekend && missingWkndNow >= 2) {
            score += (missingWkndNow - 1) * 550;
        }

        if (isFri) {
            const missingFri = targetFridays - st.fridayShifts;
            if (missingFri > 0.2) score += missingFri * cfg.fridayBalanceWeight;
            else if (missingFri <= -0.4) score -= 650;
        }

        if (shift.isWeekend || isFri) {
            const missingCombined = targetWkndPlusFri - currentWkndPlusFri;
            if (missingCombined > 0.2) {
                score += missingCombined * (cfg.wkndPlusFriBalanceWeight || 620);
            } else if (missingCombined <= -0.4) {
                score -= Math.abs(missingCombined) * (cfg.wkndPlusFriBalanceWeight || 620);
            }
        }

        if (shift.isWeekend && shift.category === "a") {
            let wkndACount = 0;
            for (let i = 0; i < st.assignedDates.length; i++) {
                if (st.assignedDates[i].isWeekend && st.assignedDates[i].category === "a") wkndACount++;
            }
            score -= wkndACount * cfg.heavyAWeekendPenalty;
        }

        score += Math.min(minDistance, idealGap * 1.8) * 7;

        return {
            score,
            isYes,
            isNo,
            wouldGoOver,
            wouldExceedDay,
            wouldExceedWknd,
            wouldExceedFridays,
            wouldExceedWkndPlusFri,
            threeDayWeekendConflict,
            splitWeekendPenalty,
            activityNote,
            alreadyOnSameDay,
            consecutiveConflict,
            weekendAdjConflict,
            tooClose,
            tightCluster,
            minDistance,
            idealGap,
            missingTotal: Math.round((prof.maxTotAllowed - st.totalShifts) * 10) / 10,
            missingDay: Math.round((prof.maxDayAllowed - st.dayShifts) * 10) / 10,
            missingWknd: Math.round((prof.maxWkndAllowed - st.weekendShifts) * 10) / 10,
            missingFri: Math.round((targetFridays - st.fridayShifts) * 10) / 10
        };
    },

    fastPlanPenalty(draft, rules, activeTeachers, profById, targetFridaysMap, targetWkndPlusFriMap) {
        const cfg = this.tuning;
        const totals = {};
        const days = {};
        const wknds = {};
        const fris = {};
        const datesByTeacher = {};
        const schoolDatesByTeacher = {};
        let wishBonus = 0;

        for (let i = 0; i < activeTeachers.length; i++) {
            const id = activeTeachers[i].id;
            totals[id] = 0;
            days[id] = 0;
            wknds[id] = 0;
            fris[id] = 0;
            datesByTeacher[id] = [];
            schoolDatesByTeacher[id] = [];
        }

        for (let sIdx = 0; sIdx < draft.shifts.length; sIdx++) {
            const s = draft.shifts[sIdx];
            const effReq = s._effReq;
            const isFri = s._isFri;
            const isTheme = Boolean(s._isThemeWknd);
            const isFirstWknd = Boolean(s._isFirstWknd);

            for (let i = 0; i < effReq; i++) {
                const id = s.assigned[i];
                if (id && totals[id] !== undefined) {
                    totals[id]++;
                    if (s.isWeekend) wknds[id]++;
                    else days[id]++;
                    if (isFri) fris[id]++;
                    datesByTeacher[id].push({ date: s.date, isWeekend: s.isWeekend, category: s.category, isTheme });
                    schoolDatesByTeacher[id].push(s.date);

                    if (s.wishes?.[id] === "o") {
                        const prof = profById[id];
                        if (isFirstWknd) {
                            wishBonus += (cfg.firstWeekendWishBonus || 950);
                        }
                        const overWknd = s.isWeekend && wknds[id] > prof.maxWkndAllowed;
                        const overDay = !s.isWeekend && days[id] > prof.maxDayAllowed;
                        const overFri = isFri && !isFirstWknd && fris[id] > (targetFridaysMap[id] + 0.6);
                        const overCombined = (s.isWeekend || isFri) && !isFirstWknd && (wknds[id] + fris[id]) > (targetWkndPlusFriMap[id] + 0.6);
                        if (!overWknd && !overDay && !overFri && !overCombined) {
                            const rarityBonus = (prof?.wishYesCount || 99) <= 3 ? 300 : 0;
                            const baseWish = (prof?.wishYesCount || 0) > 12 ? 120 : (cfg.wishSwapBonus || 400);
                            wishBonus += baseWish + rarityBonus;
                        }
                    }
                }
            }

            const tSlots = s.tripSlots;
            if (tSlots) {
                for (let i = 0; i < tSlots.length; i++) {
                    const ts = tSlots[i];
                    const id = ts.teacherId;
                    if (id && totals[id] !== undefined) {
                        totals[id]++;
                        if (ts.isWeekendCredit) wknds[id]++;
                        else days[id]++;
                        if (isFri) fris[id]++;
                        datesByTeacher[id].push({ date: s.date, isWeekend: ts.isWeekendCredit, category: s.category, isTheme: false });
                    }
                }
            }
        }

        let penalty = -wishBonus;
        const focusGapTeacherIds = new Set();

        let minRatio = 999, maxRatio = -999;

        for (let i = 0; i < activeTeachers.length; i++) {
            const t = activeTeachers[i];
            const tgt = profById[t.id].maxTotAllowed;
            if (tgt >= 5) {
                const r = totals[t.id] / tgt;
                if (r < minRatio) minRatio = r;
                if (r > maxRatio) maxRatio = r;
            }
        }

        for (let i = 0; i < activeTeachers.length; i++) {
            const t = activeTeachers[i];
            const id = t.id;
            const prof = profById[id];
            const tot = totals[id];
            const targetTot = prof.maxTotAllowed;

            const deficitWeight = t.quota >= 1.0 ? cfg.fullTimeDeficitWeight : cfg.partTimeDeficitWeight;

            const diffTotal = tot - targetTot;
            if (diffTotal > 0.1) {
                penalty += diffTotal * 8000;
            } else {
                const under = Math.abs(diffTotal);
                penalty += under * under * 900 * deficitWeight;
                if (under >= 1.9) {
                    penalty += (under - 1) * (cfg.twoUnderTotalPenalty || 4200);
                    focusGapTeacherIds.add(id);
                }
            }

            if (cfg.strictWeekendCaps && wknds[id] > prof.maxWkndAllowed) {
                penalty += (wknds[id] - prof.maxWkndAllowed) * (cfg.typeOverCapPenalty || 6500);
                focusGapTeacherIds.add(id);
            }
            if (days[id] > prof.maxDayAllowed) {
                penalty += (days[id] - prof.maxDayAllowed) * 4500;
                focusGapTeacherIds.add(id);
            }

            const missingDay = prof.maxDayAllowed - days[id];
            const missingWknd = prof.maxWkndAllowed - wknds[id];
            const diffDay = Math.abs(missingDay);
            const diffWknd = Math.abs(missingWknd);
            const diffFri = Math.abs(fris[id] - targetFridaysMap[id]);
            const diffWkndPlusFri = Math.abs((wknds[id] + fris[id]) - targetWkndPlusFriMap[id]);

            penalty += diffDay * diffDay * 340 * deficitWeight;
            penalty += diffWknd * diffWknd * 460 * deficitWeight;

            if (missingWknd >= 2) {
                penalty += (missingWknd - 1) * (cfg.twoUnderWeekendPenalty || 3400);
                focusGapTeacherIds.add(id);
            }
            if (missingDay >= 2) {
                penalty += (missingDay - 1) * (cfg.twoUnderDayPenalty || 2600);
                focusGapTeacherIds.add(id);
            }

            penalty += diffFri * diffFri * (cfg.fridayBalanceWeight || 420);
            penalty += diffWkndPlusFri * diffWkndPlusFri * (cfg.wkndPlusFriBalanceWeight || 620);

            const idealGap = prof.idealGap || 10;
            const minGoodGap = Math.max(rules.minRestDaysBetweenShifts, Math.round(idealGap * cfg.idealGapFactorPass1));
            const maxGoodGap = Math.round(idealGap * 1.9);

            const sArr = schoolDatesByTeacher[id];
            if (sArr.length >= 2) {
                sArr.sort();
                if (prof.firstAvailDate) {
                    const leadingGap = this.diffDays(sArr[0], prof.firstAvailDate);
                    if (leadingGap > cfg.maxStartDelayDays) {
                        const overDays = leadingGap - cfg.maxStartDelayDays;
                        penalty += overDays * overDays * (cfg.startDelayQuadraticWeight || 22);
                        focusGapTeacherIds.add(id);
                    }
                }
                if (prof.lastAvailDate) {
                    const trailingGap = this.diffDays(prof.lastAvailDate, sArr[sArr.length - 1]);
                    if (trailingGap > cfg.maxEndGapDays) {
                        const overEnd = trailingGap - cfg.maxEndGapDays;
                        penalty += overEnd * overEnd * 12;
                        focusGapTeacherIds.add(id);
                    }
                }
            }

            const arr = datesByTeacher[id];
            if (arr.length > 0) {
                arr.sort((a, b) => (a.date < b.date ? -1 : (a.date > b.date ? 1 : 0)));

                const wkndMap = new Map();
                const monthCounts = new Map();

                for (let k = 0; k < arr.length; k++) {
                    const wk = this.getWeekendKey(arr[k].date);
                    if (wk !== null) {
                        if (!wkndMap.has(wk)) wkndMap.set(wk, []);
                        wkndMap.get(wk).push(arr[k]);
                    }
                    const ym = arr[k].date.slice(0, 7);
                    monthCounts.set(ym, (monthCounts.get(ym) || 0) + 1);
                }

                for (const items of wkndMap.values()) {
                    if (items.length >= 3) {
                        penalty += (items.length - 2) * (cfg.threeDayWeekendPenalty || 9500);
                        focusGapTeacherIds.add(id);
                    } else if (items.length === 2) {
                        const dist = this.diffDays(items[1].date, items[0].date);
                        const isTheme = items[0].isTheme || items[1].isTheme;
                        if (dist === 2) {
                            if (isTheme) {
                                penalty -= (cfg.themeSplitBonus || 1150);
                            } else {
                                penalty += (cfg.splitWeekendPenalty || 3500);
                                focusGapTeacherIds.add(id);
                            }
                        } else {
                            penalty -= (cfg.weekendPairBonus || 550);
                        }
                    }
                }

                for (const cnt of monthCounts.values()) {
                    if (cnt >= 4) {
                        penalty += (cnt - 3) * 420;
                        focusGapTeacherIds.add(id);
                    }
                }

                let wkndCount = 0, wkndACount = 0;
                for (let k = 0; k < arr.length; k++) {
                    if (arr[k].isWeekend) {
                        wkndCount++;
                        if (arr[k].category === "a") wkndACount++;
                    }

                    for (let prev = k - 1; prev >= 0; prev--) {
                        const d = this.diffDays(arr[k].date, arr[prev].date);
                        if (d > 5) break;

                        if (this.isAdjacentWeekdayToWeekend(arr[prev].date, arr[k].date)) {
                            penalty += (cfg.weekendAdjPenalty || 5200);
                            focusGapTeacherIds.add(id);
                        }

                        if (!this.isConsecutiveWeekendAllowed(arr[prev].date, arr[k].date)) {
                            if (d <= 1) {
                                penalty += (cfg.consecutiveDaysPenalty || 12000);
                                focusGapTeacherIds.add(id);
                            } else if (d < rules.minRestDaysBetweenShifts) {
                                penalty += (rules.minRestDaysBetweenShifts - d) * (cfg.minRestViolationPenalty || 3200);
                                focusGapTeacherIds.add(id);
                            }
                        }
                    }

                    if (k > 0) {
                        const dPrev = this.diffDays(arr[k].date, arr[k - 1].date);
                        if (!this.isConsecutiveWeekendAllowed(arr[k - 1].date, arr[k].date)) {
                            if (dPrev >= rules.minRestDaysBetweenShifts && dPrev < minGoodGap) {
                                const short = minGoodGap - dPrev;
                                penalty += short * short * 150;
                                focusGapTeacherIds.add(id);
                            } else if (dPrev > maxGoodGap && arr.length >= 5) {
                                penalty += (dPrev - maxGoodGap) * 35;
                                focusGapTeacherIds.add(id);
                            }
                        }
                    }

                    if (k >= 2) {
                        const span = this.diffDays(arr[k].date, arr[k - 2].date);
                        if (span <= 14 && !this.isConsecutiveWeekendAllowed(arr[k - 2].date, arr[k - 1].date) && !this.isConsecutiveWeekendAllowed(arr[k - 1].date, arr[k].date)) {
                            penalty += 600;
                            focusGapTeacherIds.add(id);
                        }
                    }
                }
                if (wkndACount >= 3 && wkndACount / Math.max(1, wkndCount) >= 0.65) {
                    penalty += 320;
                }
            }
        }

        if (maxRatio > minRatio && minRatio < 900) {
            penalty += (maxRatio - minRatio) * (cfg.fairnessSpreadWeight || 450);
        }

        return { penalty, totals, days, wknds, fris, focusGapTeacherIds };
    },

    // Hjælper til at dække ubesatte vagter via direkte valg, 1-trins rokade eller 2-trins rokade (uden at bryde hvile eller 'x')
    fillUnassignedViaChains(draft, rules, activeShifts, activeTeachers, profById, baselineStats) {
        const sortedByQuota = [...activeTeachers].sort((a, b) => (b.quota >= 1.0 ? 1 : 0) - (a.quota >= 1.0 ? 1 : 0));

        const canTakeClean = (teacher, targetShift, curStats, excludeIds, allowBuffer = false) => {
            const ev = this.evaluateCandidate(teacher, targetShift, draft, curStats, rules, excludeIds, profById[teacher.id], baselineStats);
            if (ev.isNo || ev.alreadyOnSameDay || ev.consecutiveConflict || ev.threeDayWeekendConflict || ev.weekendAdjConflict || ev.tooClose) {
                return false;
            }
            if (ev.activityNote) {
                if (!allowBuffer || ev.activityNote.type === "trip") return false;
            }
            return true;
        };

        const hasRoomForShift = (teacher, shift, curStats) => {
            const prof = profById[teacher.id];
            const st = curStats[teacher.id];
            if ((st.totalShifts + 1) > prof.maxTotAllowed) return false;
            if (!shift.isWeekend && (st.dayShifts + 1) > prof.maxDayAllowed) return false;
            if (shift.isWeekend && (st.weekendShifts + 1) > prof.maxWkndAllowed) return false;
            return true;
        };

        let curStats = this.computeStats(draft, rules);

        activeShifts.forEach(emptyShift => {
            for (let eIdx = 0; eIdx < emptyShift._effReq; eIdx++) {
                if (emptyShift.assigned[eIdx]) continue;
                let solved = false;

                // Pass 0 = respekter rejse-buffer 100%. Pass 1 = tillad hvile-buffer (aldrig selve rejsen eller 'x') på ekstreme flaskehalse
                for (let allowBuf = 0; allowBuf <= 1 && !solved; allowBuf++) {
                    const useBuf = allowBuf === 1;

                    // 1) Direkte placering til lærer med ledig kvote
                    for (let i = 0; i < sortedByQuota.length && !solved; i++) {
                        const tA = sortedByQuota[i];
                        if (!hasRoomForShift(tA, emptyShift, curStats)) continue;
                        if (canTakeClean(tA, emptyShift, curStats, [], useBuf)) {
                            emptyShift.assigned[eIdx] = tA.id;
                            emptyShift.isAutoDraft[eIdx] = true;
                            curStats = this.computeStats(draft, rules);
                            solved = true;
                        }
                    }

                    // 2) 1-trins rokade: B tager emptyShift, og A (med ledig kvote) overtager en af B's andre vagter
                    for (let iB = 0; iB < activeTeachers.length && !solved; iB++) {
                        const tB = activeTeachers[iB];
                        for (let s1 = 0; s1 < activeShifts.length && !solved; s1++) {
                            const shiftB = activeShifts[s1];
                            if (shiftB.id === emptyShift.id || shiftB.isWeekend !== emptyShift.isWeekend) continue;
                            if (shiftB._isFirstWknd && shiftB.wishes?.[tB.id] === "o") continue;

                            const bSlot = shiftB.assigned.slice(0, shiftB._effReq).findIndex((id, idx) => id === tB.id && !shiftB.locked?.[idx]);
                            if (bSlot === -1) continue;

                            if (!canTakeClean(tB, emptyShift, curStats, [shiftB.id], useBuf)) continue;

                            for (let iA = 0; iA < sortedByQuota.length && !solved; iA++) {
                                const tA = sortedByQuota[iA];
                                if (tA.id === tB.id || !hasRoomForShift(tA, shiftB, curStats)) continue;
                                if (!canTakeClean(tA, shiftB, curStats, [], false)) continue;

                                emptyShift.assigned[eIdx] = tB.id;
                                emptyShift.isAutoDraft[eIdx] = true;
                                shiftB.assigned[bSlot] = tA.id;
                                shiftB.isAutoDraft[bSlot] = true;
                                curStats = this.computeStats(draft, rules);
                                solved = true;
                            }
                        }
                    }

                    // 3) 2-trins rokade: B -> emptyShift, C -> shiftB, A (med ledig kvote) -> shiftC
                    for (let iB = 0; iB < activeTeachers.length && !solved; iB++) {
                        const tB = activeTeachers[iB];
                        for (let s1 = 0; s1 < activeShifts.length && !solved; s1++) {
                            const shiftB = activeShifts[s1];
                            if (shiftB.id === emptyShift.id || shiftB.isWeekend !== emptyShift.isWeekend) continue;
                            if (shiftB._isFirstWknd && shiftB.wishes?.[tB.id] === "o") continue;

                            const bSlot = shiftB.assigned.slice(0, shiftB._effReq).findIndex((id, idx) => id === tB.id && !shiftB.locked?.[idx]);
                            if (bSlot === -1) continue;
                            if (!canTakeClean(tB, emptyShift, curStats, [shiftB.id], useBuf)) continue;

                            for (let iC = 0; iC < activeTeachers.length && !solved; iC++) {
                                const tC = activeTeachers[iC];
                                if (tC.id === tB.id) continue;

                                for (let s2 = 0; s2 < activeShifts.length && !solved; s2++) {
                                    const shiftC = activeShifts[s2];
                                    if (shiftC.id === emptyShift.id || shiftC.id === shiftB.id || shiftC.isWeekend !== shiftB.isWeekend) continue;
                                    if (shiftC._isFirstWknd && shiftC.wishes?.[tC.id] === "o") continue;

                                    const cSlot = shiftC.assigned.slice(0, shiftC._effReq).findIndex((id, idx) => id === tC.id && !shiftC.locked?.[idx]);
                                    if (cSlot === -1) continue;
                                    if (!canTakeClean(tC, shiftB, curStats, [shiftC.id], false)) continue;

                                    for (let iA = 0; iA < sortedByQuota.length && !solved; iA++) {
                                        const tA = sortedByQuota[iA];
                                        if (tA.id === tB.id || tA.id === tC.id || !hasRoomForShift(tA, shiftC, curStats)) continue;
                                        if (!canTakeClean(tA, shiftC, curStats, [], false)) continue;

                                        emptyShift.assigned[eIdx] = tB.id;
                                        emptyShift.isAutoDraft[eIdx] = true;
                                        shiftB.assigned[bSlot] = tC.id;
                                        shiftB.isAutoDraft[bSlot] = true;
                                        shiftC.assigned[cSlot] = tA.id;
                                        shiftC.isAutoDraft[cSlot] = true;
                                        curStats = this.computeStats(draft, rules);
                                        solved = true;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });
    },

    generateOptimalDraft(state, rules) {
        const cfg = this.tuning;

        const draft = this.distributeTripHosts(state, rules, null);
        const activeTeachers = draft.teachers.filter(t => t.quota > 0 && t.targetTotal > 0.1);
        const teacherById = new Map(activeTeachers.map(t => [t.id, t]));

        const firstWeekendKey = this.getFirstWeekendKey(draft);
        const themeWeekendKeys = new Set();
        draft.shifts.forEach(s => {
            const effReq = this.getEffectiveReqHosts(draft, s);
            const wk = this.getWeekendKey(s.date);
            if (wk !== null && effReq >= 2) themeWeekendKeys.add(wk);
        });

        let totalFridaySlots = 0;
        let totalWeekendSlots = 0;
        draft.shifts.forEach(s => {
            s._effReq = this.getEffectiveReqHosts(draft, s);
            s._isFri = this.isFridayDate(s);
            const wk = this.getWeekendKey(s.date);
            s._isThemeWknd = wk !== null && themeWeekendKeys.has(wk);
            s._isFirstWknd = wk !== null && wk === firstWeekendKey;

            if (s._effReq > 0) {
                if (s._isFri) totalFridaySlots += s._effReq;
                if (s.isWeekend) totalWeekendSlots += s._effReq;
            }
            (s.tripSlots || []).forEach(ts => {
                if (s._isFri) totalFridaySlots += 1;
                const countsAsWknd = typeof ts.isWeekendCredit === "boolean" ? ts.isWeekendCredit : s.isWeekend;
                if (countsAsWknd) totalWeekendSlots += 1;
            });

            if (!Array.isArray(s.locked)) s.locked = Array(s._effReq).fill(false);
            if (!Array.isArray(s.isAutoDraft)) s.isAutoDraft = Array(s._effReq).fill(false);

            for (let i = 0; i < s._effReq; i++) {
                if (!s.locked[i]) {
                    s.assigned[i] = null;
                    s.isAutoDraft[i] = false;
                }
            }
        });

        const baselineStats = this.computeStats(draft, rules);

        const profById = {};
        activeTeachers.forEach(t => {
            profById[t.id] = this.getTeacherAvailabilityProfile(t, draft, rules);
        });

        const totalQuota = activeTeachers.reduce((sum, t) => sum + (t.quota || 0), 0);
        const totalWkndPlusFriSlots = totalWeekendSlots + totalFridaySlots;
        const targetFridaysMap = {};
        const targetWkndPlusFriMap = {};
        activeTeachers.forEach(t => {
            const share = totalQuota > 0 ? (t.quota / totalQuota) : 0;
            targetFridaysMap[t.id] = Math.round((share * totalFridaySlots) * 10) / 10;
            targetWkndPlusFriMap[t.id] = Math.round((share * totalWkndPlusFriSlots) * 10) / 10;
        });

        const isIdealSpacedClean = (c) => {
            if (c.isNo || c.alreadyOnSameDay || c.wouldGoOver || c.activityNote) return false;
            if (c.threeDayWeekendConflict || c.splitWeekendPenalty || c.consecutiveConflict || c.weekendAdjConflict || c.tooClose || c.tightCluster) return false;
            if (cfg.strictWeekendCaps && c.wouldExceedWknd) return false;
            if (c.wouldExceedDay || c.wouldExceedFridays || c.wouldExceedWkndPlusFri) return false;
            const minTarget = Math.max(rules.minRestDaysBetweenShifts, Math.round(c.idealGap * cfg.idealGapFactorPass1));
            if (c.minDistance < minTarget) return false;
            return true;
        };

        const isStrictTypeClean = (c) => {
            if (c.isNo || c.alreadyOnSameDay || c.wouldGoOver || c.activityNote) return false;
            if (c.threeDayWeekendConflict || c.splitWeekendPenalty || c.consecutiveConflict || c.weekendAdjConflict || c.tooClose || c.tightCluster) return false;
            if (cfg.strictWeekendCaps && c.wouldExceedWknd) return false;
            if (c.wouldExceedDay || c.wouldExceedFridays || c.wouldExceedWkndPlusFri) return false;
            const minTarget = Math.max(rules.minRestDaysBetweenShifts, Math.round(c.idealGap * cfg.idealGapFactorPass2));
            if (c.minDistance < minTarget) return false;
            return true;
        };

        const isCleanCandidate = (c) => {
            if (c.isNo || c.alreadyOnSameDay || c.wouldGoOver || c.activityNote) return false;
            if (cfg.strictWeekendCaps && c.wouldExceedWknd) return false;
            if (c.wouldExceedDay) return false;
            if (c.threeDayWeekendConflict || c.splitWeekendPenalty || c.consecutiveConflict || c.weekendAdjConflict || c.tooClose || c.tightCluster) return false;
            return true;
        };

        const isRestSafeCandidate = (c) => {
            if (c.isNo || c.alreadyOnSameDay || c.wouldGoOver || c.activityNote) return false;
            if (cfg.strictWeekendCaps && c.wouldExceedWknd) return false;
            if (c.wouldExceedDay) return false;
            if (c.threeDayWeekendConflict || c.consecutiveConflict || c.weekendAdjConflict || c.tooClose) return false;
            return true;
        };

        const isFallbackCandidate = (c) => {
            if (c.isNo || c.alreadyOnSameDay || c.wouldGoOver || c.activityNote) return false;
            if (cfg.strictWeekendCaps && c.wouldExceedWknd) return false;
            if (c.wouldExceedDay) return false;
            if (c.threeDayWeekendConflict || c.consecutiveConflict || c.weekendAdjConflict || c.tooClose) return false;
            return true;
        };

        const countCandidates = (shift, stats, filterFn) => {
            let cnt = 0;
            for (let i = 0; i < activeTeachers.length; i++) {
                const t = activeTeachers[i];
                if (filterFn(this.evaluateCandidate(t, shift, draft, stats, rules, [], profById[t.id], baselineStats))) cnt++;
            }
            return cnt;
        };

        const tryAssignBest = (shift, slotIndex, stats, filterFn, requireWish = false) => {
            let bestTeacher = null;
            let bestScore = -Infinity;

            for (let i = 0; i < activeTeachers.length; i++) {
                const t = activeTeachers[i];
                const c = this.evaluateCandidate(t, shift, draft, stats, rules, [], profById[t.id], baselineStats);
                if (!filterFn(c)) continue;
                if (requireWish && !c.isYes) continue;
                if (c.score > bestScore) {
                    bestScore = c.score;
                    bestTeacher = t;
                }
            }

            if (bestTeacher) {
                shift.assigned[slotIndex] = bestTeacher.id;
                shift.isAutoDraft[slotIndex] = true;
                return true;
            }
            return false;
        };

        const activeShifts = draft.shifts.filter(s => s._effReq > 0);

        // Trin 3A-0: Prioritér 'o'-ønsker på semestrets ALLERFØRSTE weekend allerførst!
        let curStats = this.computeStats(draft, rules);
        activeShifts
            .filter(s => s._isFirstWknd)
            .forEach(s => {
                for (let i = 0; i < s._effReq; i++) {
                    if (!s.assigned[i] && tryAssignBest(s, i, curStats, isCleanCandidate, true)) {
                        curStats = this.computeStats(draft, rules);
                    }
                }
            });

        // Trin 3A: Placer øvrige 'o'-ønsker (sværeste dage først)
        const countWishYesOnShift = (shift) => {
            let cnt = 0;
            for (let i = 0; i < activeTeachers.length; i++) {
                if (shift.wishes?.[activeTeachers[i].id] === "o") cnt++;
            }
            return cnt || 999;
        };

        [...activeShifts]
            .sort((a, b) => {
                const wa = countWishYesOnShift(a);
                const wb = countWishYesOnShift(b);
                if (wa !== wb) return wa - wb;
                return countCandidates(a, curStats, isIdealSpacedClean) - countCandidates(b, curStats, isIdealSpacedClean);
            })
            .forEach(s => {
                for (let i = 0; i < s._effReq; i++) {
                    if (!s.assigned[i] && tryAssignBest(s, i, curStats, isIdealSpacedClean, true)) {
                        curStats = this.computeStats(draft, rules);
                    }
                }
            });

        // Trin 3B: ÆGTE flaskehalse (<= 5 kandidater, fx lige efter rejseuge eller før Folkemøde) besættes ALTID allerførst!
        for (let round = 0; round < 24; round++) {
            curStats = this.computeStats(draft, rules);
            const openShifts = activeShifts
                .filter(s => s.assigned.slice(0, s._effReq).some(v => !v))
                .map(s => ({ s, cnt: countCandidates(s, curStats, isIdealSpacedClean) }))
                .sort((a, b) => {
                    // Kritiske flaskehals-dage får absolut førsteret uanset måned og ugedag
                    if (a.cnt <= 5 || b.cnt <= 5) {
                        if (a.cnt !== b.cnt) return a.cnt - b.cnt;
                    }
                    if (a.s.isWeekend !== b.s.isWeekend && Math.abs(a.cnt - b.cnt) <= 3) {
                        return a.s.isWeekend ? -1 : 1;
                    }
                    if (Math.abs(a.cnt - b.cnt) <= 1) {
                        return a.s.date < b.s.date ? -1 : 1;
                    }
                    return a.cnt - b.cnt;
                });

            if (openShifts.length === 0) break;
            let placedAny = false;
            for (let sIdx = 0; sIdx < openShifts.length; sIdx++) {
                const s = openShifts[sIdx].s;
                for (let i = 0; i < s._effReq; i++) {
                    if (!s.assigned[i] && tryAssignBest(s, i, curStats, isIdealSpacedClean, false)) {
                        placedAny = true;
                        curStats = this.computeStats(draft, rules);
                    }
                }
            }
            if (!placedAny) break;
        }

        // Trin 3C: Gradvis lempelse af ideal-afstand på åbne dage (sværeste dage først)
        [isStrictTypeClean, isCleanCandidate, isRestSafeCandidate, isFallbackCandidate].forEach(filterFn => {
            curStats = this.computeStats(draft, rules);
            [...activeShifts]
                .filter(s => s.assigned.slice(0, s._effReq).some(v => !v))
                .sort((a, b) => countCandidates(a, curStats, filterFn) - countCandidates(b, curStats, filterFn))
                .forEach(s => {
                    for (let i = 0; i < s._effReq; i++) {
                        if (!s.assigned[i] && tryAssignBest(s, i, curStats, filterFn, false)) {
                            curStats = this.computeStats(draft, rules);
                        }
                    }
                });
        });

        // Trin 3D: Første rokade-runde for evt. låste flaskehalsdage
        this.fillUnassignedViaChains(draft, rules, activeShifts, activeTeachers, profById, baselineStats);

        // Trin 4: Bytte-optimering (kun på besatte, ulåste pladser)
        const unlockedSlots = [];
        activeShifts.forEach(s => {
            for (let i = 0; i < s._effReq; i++) {
                if (!s.locked?.[i]) {
                    unlockedSlots.push({ shift: s, slotIndex: i });
                }
            }
        });

        const blockedDatesByTeacher = {};
        activeTeachers.forEach(t => {
            const set = new Set();
            activeShifts.forEach(s => {
                const wish = s.wishes?.[t.id] || "";
                if (window.APP_SETTINGS.csvMapping.wishNo.some(w => wish.includes(w))) {
                    set.add(s.date);
                    return;
                }
                for (const act of (draft.activities || [])) {
                    if (!(act.credits || []).some(c => c.teacher === t.id)) continue;
                    const buf = parseInt(act.bufferDays ?? rules.defaultTripBufferDays, 10) || 0;
                    if (s.date >= act.start && s.date <= act.end) { set.add(s.date); break; }
                    const before = this.diffDays(act.start, s.date);
                    const after = this.diffDays(s.date, act.end);
                    if ((before > 0 && before <= buf) || (after > 0 && after <= buf)) { set.add(s.date); break; }
                }
            });
            blockedDatesByTeacher[t.id] = set;
        });

        let evalState = this.fastPlanPenalty(draft, rules, activeTeachers, profById, targetFridaysMap, targetWkndPlusFriMap);

        const isProtectedWish = (shift, teacherId, evState, someoneNeeds2Wknd = false, someoneNeeds2Total = false) => {
            if (!cfg.protectGrantedWishes || shift.wishes?.[teacherId] !== "o") return false;
            if (shift._isFirstWknd) return true;
            const prof = profById[teacherId];
            if (!prof) return false;
            if (someoneNeeds2Wknd && shift.isWeekend && evState.wknds[teacherId] >= prof.maxWkndAllowed) return false;
            if (someoneNeeds2Total && evState.totals[teacherId] >= prof.maxTotAllowed) return false;

            const isFri = shift._isFri ?? this.isFridayDate(shift);
            const overWknd = shift.isWeekend && evState.wknds[teacherId] > prof.maxWkndAllowed;
            const overDay = !shift.isWeekend && evState.days[teacherId] > prof.maxDayAllowed;
            const overFri = isFri && evState.fris[teacherId] > (targetFridaysMap[teacherId] + 0.6);
            const overCombined = (shift.isWeekend || isFri) && (evState.wknds[teacherId] + evState.fris[teacherId]) > (targetWkndPlusFriMap[teacherId] + 0.6);
            return !overWknd && !overDay && !overFri && !overCombined;
        };

        for (let iter = 0; iter < cfg.swapOptimizationRounds; iter++) {
            let improved = false;

            const someoneNeeds2Wknd = activeTeachers.some(t => (profById[t.id].maxWkndAllowed - evalState.wknds[t.id]) >= 2);
            const someoneNeeds2Total = activeTeachers.some(t => (profById[t.id].maxTotAllowed - evalState.totals[t.id]) >= 2);

            // 4A. Direkte overtagelse
            const underTeachers = [...activeTeachers]
                .filter(t => (profById[t.id].maxTotAllowed - evalState.totals[t.id]) >= 1)
                .sort((a, b) => {
                    const missA = profById[a.id].maxTotAllowed - evalState.totals[a.id];
                    const missB = profById[b.id].maxTotAllowed - evalState.totals[b.id];
                    if (missA !== missB) return missB - missA;
                    if ((a.quota >= 1.0) !== (b.quota >= 1.0)) return a.quota >= 1.0 ? -1 : 1;
                    return 0;
                });

            if (underTeachers.length > 0) {
                for (let u = 0; u < unlockedSlots.length && !improved; u++) {
                    const slot = unlockedSlots[u];
                    const oldId = slot.shift.assigned[slot.slotIndex];
                    if (!oldId) continue;
                    if (isProtectedWish(slot.shift, oldId, evalState, someoneNeeds2Wknd, someoneNeeds2Total)) continue;

                    const oldProf = profById[oldId];
                    const oldMissing = oldProf ? (oldProf.maxTotAllowed - evalState.totals[oldId]) : 0;
                    const oldMissingWknd = oldProf ? (oldProf.maxWkndAllowed - evalState.wknds[oldId]) : 0;
                    const oldTeacher = teacherById.get(oldId);

                    for (let k = 0; k < underTeachers.length; k++) {
                        const cand = underTeachers[k];
                        if (cand.id === oldId) continue;
                        const candProf = profById[cand.id];
                        const candMissing = candProf.maxTotAllowed - evalState.totals[cand.id];
                        const candMissingWknd = candProf.maxWkndAllowed - evalState.wknds[cand.id];

                        const allowFullTimeTakeover = cand.quota >= 1.0 && candMissing >= 1 && oldTeacher && oldTeacher.quota < 1.0 && oldMissing === 0;
                        const allowWeekendRescue = slot.shift.isWeekend && candMissingWknd >= 2 && oldMissingWknd <= 0 && oldMissing <= 1;
                        if (!allowFullTimeTakeover && !allowWeekendRescue && (candMissing - oldMissing) < 1) continue;

                        if (cfg.strictWeekendCaps && slot.shift.isWeekend && (evalState.wknds[cand.id] + 1) > candProf.maxWkndAllowed) continue;
                        if (!slot.shift.isWeekend && (evalState.days[cand.id] + 1) > candProf.maxDayAllowed) continue;

                        if (blockedDatesByTeacher[cand.id].has(slot.shift.date)) continue;
                        if (slot.shift.assigned.slice(0, slot.shift._effReq).includes(cand.id)) continue;

                        slot.shift.assigned[slot.slotIndex] = cand.id;
                        const nextEval = this.fastPlanPenalty(draft, rules, activeTeachers, profById, targetFridaysMap, targetWkndPlusFriMap);
                        if (nextEval.penalty < evalState.penalty - 20) {
                            evalState = nextEval;
                            slot.shift.isAutoDraft[slot.slotIndex] = true;
                            improved = true;
                            break;
                        } else {
                            slot.shift.assigned[slot.slotIndex] = oldId;
                        }
                    }
                }
            }
            if (improved) continue;

            // 4B. 3-vejs kædebytte ved weekend-underskud på 2+
            const starvedWkndTeachers = activeTeachers.filter(t =>
                (profById[t.id].maxWkndAllowed - evalState.wknds[t.id]) >= 2 &&
                (profById[t.id].maxTotAllowed - evalState.totals[t.id]) >= 1
            );

            if (starvedWkndTeachers.length > 0) {
                for (let sIdx = 0; sIdx < starvedWkndTeachers.length && !improved; sIdx++) {
                    const starved = starvedWkndTeachers[sIdx];
                    for (let w = 0; w < unlockedSlots.length && !improved; w++) {
                        const wkSlot = unlockedSlots[w];
                        if (!wkSlot.shift.isWeekend) continue;
                        const donorB = wkSlot.shift.assigned[wkSlot.slotIndex];
                        if (!donorB || donorB === starved.id) continue;
                        if (wkSlot.shift._isFirstWknd && wkSlot.shift.wishes?.[donorB] === "o") continue;
                        if (!profById[donorB] || (profById[donorB].maxWkndAllowed - evalState.wknds[donorB]) > 0) continue;
                        if (blockedDatesByTeacher[starved.id].has(wkSlot.shift.date)) continue;
                        if (wkSlot.shift.assigned.slice(0, wkSlot.shift._effReq).includes(starved.id)) continue;

                        if (evalState.days[donorB] < profById[donorB].maxDayAllowed) {
                            for (let d = 0; d < unlockedSlots.length && !improved; d++) {
                                const daySlot = unlockedSlots[d];
                                if (daySlot.shift.isWeekend) continue;
                                const donorC = daySlot.shift.assigned[daySlot.slotIndex];
                                if (!donorC || donorC === donorB || donorC === starved.id) continue;
                                if (!profById[donorC]) continue;
                                const cMissingTot = profById[donorC].maxTotAllowed - evalState.totals[donorC];
                                if (cMissingTot >= 1) continue;
                                if (blockedDatesByTeacher[donorB].has(daySlot.shift.date)) continue;
                                if (daySlot.shift.assigned.slice(0, daySlot.shift._effReq).includes(donorB)) continue;

                                wkSlot.shift.assigned[wkSlot.slotIndex] = starved.id;
                                daySlot.shift.assigned[daySlot.slotIndex] = donorB;
                                const nextEval = this.fastPlanPenalty(draft, rules, activeTeachers, profById, targetFridaysMap, targetWkndPlusFriMap);
                                if (nextEval.penalty < evalState.penalty - 25) {
                                    evalState = nextEval;
                                    wkSlot.shift.isAutoDraft[wkSlot.slotIndex] = true;
                                    daySlot.shift.isAutoDraft[daySlot.slotIndex] = true;
                                    improved = true;
                                    break;
                                } else {
                                    wkSlot.shift.assigned[wkSlot.slotIndex] = donorB;
                                    daySlot.shift.assigned[daySlot.slotIndex] = donorC;
                                }
                            }
                        }
                    }
                }
            }
            if (improved) continue;

            // 4C. 1-til-1 bytte
            const focusIds = new Set([
                ...evalState.focusGapTeacherIds,
                ...activeTeachers
                    .filter(t => {
                        const prof = profById[t.id];
                        return Math.abs(evalState.days[t.id] - prof.maxDayAllowed) >= 1 ||
                            Math.abs(evalState.wknds[t.id] - prof.maxWkndAllowed) >= 1 ||
                            Math.abs(evalState.fris[t.id] - targetFridaysMap[t.id]) >= 0.9 ||
                            Math.abs((evalState.wknds[t.id] + evalState.fris[t.id]) - targetWkndPlusFriMap[t.id]) >= 0.8;
                    })
                    .map(t => t.id)
            ]);
            if (focusIds.size === 0) break;

            for (let a = 0; a < unlockedSlots.length && !improved; a++) {
                const slotA = unlockedSlots[a];
                const idA = slotA.shift.assigned[slotA.slotIndex];
                if (!idA || !focusIds.has(idA)) continue;
                if (isProtectedWish(slotA.shift, idA, evalState, someoneNeeds2Wknd, someoneNeeds2Total)) continue;

                for (let b = 0; b < unlockedSlots.length; b++) {
                    if (a === b) continue;
                    const slotB = unlockedSlots[b];
                    if (slotA.shift.id === slotB.shift.id) continue;

                    const idB = slotB.shift.assigned[slotB.slotIndex];
                    if (!idB || idA === idB) continue;
                    if (isProtectedWish(slotB.shift, idB, evalState, someoneNeeds2Wknd, someoneNeeds2Total)) continue;

                    if (blockedDatesByTeacher[idB].has(slotA.shift.date) || blockedDatesByTeacher[idA].has(slotB.shift.date)) continue;
                    if (slotA.shift.assigned.slice(0, slotA.shift._effReq).includes(idB)) continue;
                    if (slotB.shift.assigned.slice(0, slotB.shift._effReq).includes(idA)) continue;

                    if (cfg.strictWeekendCaps) {
                        const aGainsWknd = !slotA.shift.isWeekend && slotB.shift.isWeekend;
                        const bGainsWknd = slotA.shift.isWeekend && !slotB.shift.isWeekend;
                        if (aGainsWknd && (evalState.wknds[idA] + 1) > profById[idA].maxWkndAllowed) continue;
                        if (bGainsWknd && (evalState.wknds[idB] + 1) > profById[idB].maxWkndAllowed) continue;
                    }
                    const aGainsDay = slotA.shift.isWeekend && !slotB.shift.isWeekend;
                    const bGainsDay = !slotA.shift.isWeekend && slotB.shift.isWeekend;
                    if (aGainsDay && (evalState.days[idA] + 1) > profById[idA].maxDayAllowed) continue;
                    if (bGainsDay && (evalState.days[idB] + 1) > profById[idB].maxDayAllowed) continue;

                    slotA.shift.assigned[slotA.slotIndex] = idB;
                    slotB.shift.assigned[slotB.slotIndex] = idA;
                    const nextEval = this.fastPlanPenalty(draft, rules, activeTeachers, profById, targetFridaysMap, targetWkndPlusFriMap);
                    if (nextEval.penalty < evalState.penalty - 20) {
                        evalState = nextEval;
                        slotA.shift.isAutoDraft[slotA.slotIndex] = true;
                        slotB.shift.isAutoDraft[slotB.slotIndex] = true;
                        improved = true;
                        break;
                    } else {
                        slotA.shift.assigned[slotA.slotIndex] = idA;
                        slotB.shift.assigned[slotB.slotIndex] = idB;
                    }
                }
            }

            if (!improved) break;
        }

        // Trin 5: Afsluttende rokade EFTER bytte-optimeringen, så 0 dage efterlades åbne
        this.fillUnassignedViaChains(draft, rules, activeShifts, activeTeachers, profById, baselineStats);

        draft.shifts.forEach(s => {
            delete s._effReq;
            delete s._isFri;
            delete s._isThemeWknd;
            delete s._isFirstWknd;
        });

        return draft;
    }
};
(function () {
    'use strict';

    // =========================================================================
    // ⭐ Google Apps Script 웹 앱 배포 URL을 입력하세요 ⭐
    // =========================================================================
    var GAS_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbxx4sYH8WB9TZxJUnLWsZvDNb0FrJN_MF5W_cpo8q8vJJa7OYoMwbHv8ih0EfpcIhv6/exec';

    // =========================================================================
    // 상태 변수
    // =========================================================================
    var currentStudent = null;
    var currentGroupInfo = null;
    var classGroups = [];
    var classRepPresenters = [];
    var myPeerEvals = {};
    var peerStarDraft = {};
    var activeStudentDate = '';
    var minAiCount = 0;
    var maxAiCount = 7;
    var aiUsedCount = 0;
    var chatHistory = [];
    var savedRange = null;

    var mediaRecorder = null;
    var audioChunks = [];
    var isRecording = false;

    var adminStudents = [];
    var adminCurrentGroups = [];
    var adminRepPresenters = [];
    var adminAiLimit = { minCount: 0, maxCount: 7, configured: false };
    var adminLoadedKey = '';
    var yearMap = {};
    var latestBackendConnected = true;
    var loadingCount = 0;

    // =========================================================================
    // 공통 유틸 & 금칙어 필터
    // =========================================================================
    function getLocalTodayStr() {
        var now = new Date();
        var y = now.getFullYear();
        var m = ('0' + (now.getMonth() + 1)).slice(-2);
        var d = ('0' + now.getDate()).slice(-2);
        return y + '-' + m + '-' + d;
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function setDisabled(idOrEl, disabled) {
        var el = typeof idOrEl === 'string' ? document.getElementById(idOrEl) : idOrEl;
        if (el) el.disabled = !!disabled;
    }

    function normalizeClassNum(val) {
        var digits = String(val || '').replace(/반|\s+/g, '').replace(/[^0-9]/g, '');
        return digits ? String(Number(digits)) : '';
    }

    function isAllClassesVal(val) {
        return String(val || '').trim() === '전체';
    }

    function normalizeAdminClassInput(val) {
        var raw = String(val || '').trim();
        if (raw === '전체') return '전체';
        return normalizeClassNum(raw);
    }

    function isLeaderRole(role) {
        var r = String(role || '').trim();
        return r === '발표자' || r === '질문 해결(발표)';
    }

    function formatRoleDisplay(role) {
        if (!role) return '미배정';
        return isLeaderRole(role) ? (role + ' · 조장') : role;
    }

    function formatRoleHtml(role) {
        if (!role) return '미배정';
        if (isLeaderRole(role)) {
            return escapeHtml(role) + ' · <span class="leader-text">조장</span>';
        }
        return escapeHtml(role);
    }

    function isRepPresenter(repList, studentId, className) {
        if (!repList || !repList.length) return false;
        var target = String(studentId || '').trim();
        var normCls = className ? normalizeClassNum(className) : '';
        return repList.some(function (r) {
            if (String(r.studentId || '').trim() !== target) return false;
            if (normCls && r.className && normalizeClassNum(r.className) !== normCls) return false;
            return true;
        });
    }

    function renderRepBanner(bannerId, repList, emptyMsg, showClassPrefix) {
        var el = document.getElementById(bannerId);
        if (!el) return;
        if (!repList || repList.length === 0) {
            el.className = 'rep-presenter-banner empty';
            el.textContent = emptyMsg || '오늘의 대표 발표자: 추첨 전';
            return;
        }
        el.className = 'rep-presenter-banner';
        var chips = repList.map(function (r) {
            var clsPrefix = (showClassPrefix && r.className) ? ('(' + escapeHtml(r.className) + ') ') : '';
            return '<span class="rep-chip">👑 ' + clsPrefix + escapeHtml(r.group) + '조 · '
                + escapeHtml(r.studentId) + ' ' + escapeHtml(r.name) + '</span>';
        }).join('');
        el.innerHTML = '<span class="rep-banner-title">🎉 오늘의 대표 발표자 (' + repList.length + '명)</span>'
            + '<div class="rep-chip-list">' + chips + '</div>';
    }

    function showCustomAlert(title, message) {
        document.getElementById('customAlertTitle').textContent = title;
        document.getElementById('customAlertMessage').textContent = message;
        document.getElementById('customAlertOverlay').style.display = 'flex';
    }

    function hasBlockedWord(text) {
        var cleaned = String(text || '').replace(/\s+/g, '').toLowerCase();
        var patterns = [
            /시발|씨발|ㅅㅂ|ㅆㅂ|병신|ㅂㅅ|개새|지랄|ㅈㄹ|미친놈|미친년|존나|ㅈㄴ|꺼져|닥쳐|새끼/,
            /섹스|야동|음란|자위|성관계|보지|자지|딸딸이|성폭행|강간|포르노|19금/,
            /대통령|국회의원|민주당|국민의힘|좌파|우파|빨갱이|탄핵|정권|여당|야당|선거운동/
        ];
        return patterns.some(function (re) { return re.test(cleaned); });
    }

    function showLoading(message) {
        loadingCount++;
        var overlay = document.getElementById('loadingOverlay');
        var textEl = document.getElementById('loadingMessage');
        if (textEl) {
            textEl.textContent = message || '처리 중입니다...';
        }
        if (overlay) {
            overlay.style.display = 'flex';
        }
    }

    function hideLoading() {
        loadingCount = Math.max(0, loadingCount - 1);
        if (loadingCount === 0) {
            var overlay = document.getElementById('loadingOverlay');
            if (overlay) {
                overlay.style.display = 'none';
            }
        }
    }

    function getDefaultLoadingMessage(payload) {
        var action = payload && payload.action;
        if (action === 'register') return '회원가입 및 개인 문서 탭을 생성하는 중입니다...';
        if (action === 'login') return '로그인 중입니다...';
        if (action === 'adminLogin') return '관리자 접속을 확인하는 중입니다...';
        if (action === 'getClassGroups') return '수업 정보를 불러오는 중입니다...';
        if (action === 'aiChat') return 'AI 도우미가 답변을 작성하는 중입니다...';
        if (action === 'submitWork') return '활동 내용을 문서에 저장하는 중입니다...';
        if (action === 'uploadAudio') return '발표 음성을 저장하고 변환하는 중입니다...';
        if (action === 'submitQuestion') return '질문을 등록하는 중입니다...';
        if (action === 'submitPeerEval') return '동료 평가를 저장하는 중입니다...';
        if (action === 'adminGetClassData') return '학생 명단 및 조 편성을 불러오는 중입니다...';
        if (action === 'adminGetStudentRecords') return '학생 활동 기록을 불러오는 중입니다...';
        if (action === 'adminGetAiLimit') return 'AI 질문 횟수 설정을 불러오는 중입니다...';
        if (action === 'adminSaveAiLimit') return 'AI 질문 가능 횟수를 저장하는 중입니다...';
        if (action === 'adminGetDateQuestions') return '선택한 날짜의 질문 목록을 불러오는 중입니다...';
        if (action === 'adminAssignQuestions') return '각 조로 질문을 배정하는 중입니다...';
        if (action === 'adminAssignGroups') {
            return payload.mode === 'rotate'
                ? '역할 순환을 적용하는 중입니다...'
                : '조원 편성을 저장하는 중입니다...';
        }
        if (action === 'adminPickRepPresenter') {
            return payload.mode === 'manual'
                ? '선택한 대표 발표자를 저장하는 중입니다...'
                : '오늘의 대표 발표자를 추첨하는 중입니다...';
        }
        if (action === 'adminSaveObservation') return '관찰 기록을 저장하는 중입니다...';
        if (action === 'adminDeleteObservation') return '관찰 기록을 삭제하는 중입니다...';
        if (action === 'adminGenerateSaengibu') return '생활기록부 문구를 생성하는 중입니다...';
        return '잠시만 기다려 주세요...';
    }

    function callApi(payload, options) {
        if (!GAS_WEB_APP_URL || GAS_WEB_APP_URL.indexOf('http') !== 0) {
            return Promise.reject(new Error('main.js에 GAS 웹 앱 URL을 먼저 입력해 주세요.'));
        }
        var useLoading = !(options && options.silent);
        if (useLoading) {
            var msg = (options && options.loadingMessage) || getDefaultLoadingMessage(payload);
            showLoading(msg);
        }
        return fetch(GAS_WEB_APP_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payload),
            redirect: 'follow'
        }).then(function (res) {
            if (!res.ok) throw new Error('서버 오류: ' + res.status);
            return res.json();
        }).then(function (data) {
            if (!data.success) throw new Error(data.error || '처리 실패');
            if (useLoading) hideLoading();
            return data;
        }).catch(function (err) {
            if (useLoading) hideLoading();
            throw err;
        });
    }

    function syncStudentDateInputs(dateStr) {
        activeStudentDate = dateStr || getLocalTodayStr();
        document.querySelectorAll('.st-date-sync').forEach(function (el) {
            el.value = activeStudentDate;
        });
    }

    // =========================================================================
    // 학년도 / 반 목록 불러오기
    // =========================================================================
    function loadMeta() {
        var today = getLocalTodayStr();
        syncStudentDateInputs(today);
        document.getElementById('admDate').value = today;
        document.getElementById('obsDateInput').value = today;

        if (!GAS_WEB_APP_URL || GAS_WEB_APP_URL.indexOf('http') !== 0) return;
        callApi({ action: 'getMeta' }, { silent: true }).then(function (data) {
            latestBackendConnected = !!data.backendVersion;
            var rawMap = data.yearMap || {};
            yearMap = {};
            Object.keys(rawMap).forEach(function (y) {
                var seen = {};
                (rawMap[y] || []).forEach(function (c) {
                    var norm = normalizeClassNum(c);
                    if (norm) seen[norm] = true;
                });
                yearMap[y] = Object.keys(seen).sort(function (a, b) {
                    return Number(a) - Number(b);
                });
            });

            var yearList = document.getElementById('yearList');
            yearList.innerHTML = (data.years || []).map(function (y) {
                return '<option value="' + escapeHtml(y) + '"></option>';
            }).join('');
            if (data.years && data.years.length > 0) {
                document.getElementById('regYear').value = data.years[0];
                document.getElementById('admYear').value = data.years[0];
                updateClassDatalist(data.years[0]);
            }
            if (data.today) {
                syncStudentDateInputs(data.today);
                document.getElementById('admDate').value = data.today;
                document.getElementById('obsDateInput').value = data.today;
            }
        }).catch(function () {});
    }

    function updateClassDatalist(year) {
        var list = yearMap[year] || [];
        var cleanList = [];
        list.forEach(function (c) {
            var norm = normalizeClassNum(c);
            if (norm && cleanList.indexOf(norm) === -1) cleanList.push(norm);
        });
        cleanList.sort(function (a, b) { return Number(a) - Number(b); });

        var regOpts = cleanList.map(function (c) {
            return '<option value="' + escapeHtml(c) + '"></option>';
        }).join('');
        document.getElementById('classList').innerHTML = regOpts;

        var admListEl = document.getElementById('admClassList');
        if (admListEl) {
            admListEl.innerHTML = '<option value="전체"></option>' + regOpts;
        }
    }

    // =========================================================================
    // 인증 (로그인 / 회원가입 / 관리자)
    // =========================================================================
    function switchAuthTab(tab) {
        var topTabs = document.getElementById('authTopTabs');
        topTabs.classList.toggle('hidden', tab === 'register');

        document.querySelectorAll('[data-auth-tab]').forEach(function (btn) {
            btn.classList.toggle('active', btn.getAttribute('data-auth-tab') === tab);
        });
        document.getElementById('tabLogin').classList.toggle('hidden', tab !== 'login');
        document.getElementById('tabRegister').classList.toggle('hidden', tab !== 'register');
        document.getElementById('tabAdmin').classList.toggle('hidden', tab !== 'admin');
    }

    function handleRegister() {
        var year = document.getElementById('regYear').value.trim();
        var rawClass = document.getElementById('regClass').value.trim();
        var studentId = document.getElementById('regId').value.trim();
        var name = document.getElementById('regName').value.trim();
        var password = document.getElementById('regPw').value.trim();

        if (!year || !rawClass || !studentId || !name || !password) {
            showCustomAlert('입력 확인', '모든 항목을 입력해 주세요.');
            return;
        }
        if (!/^\d+$/.test(rawClass)) {
            showCustomAlert('반 입력 확인', '반은 숫자만 입력해 주세요. (예: 1)');
            return;
        }
        if (password.length < 4) {
            showCustomAlert('비밀번호 확인', '비밀번호는 4자리 이상으로 설정해 주세요.');
            return;
        }

        var className = String(Number(rawClass));
        var btn = document.getElementById('btnRegister');
        setDisabled(btn, true);
        btn.textContent = '처리 중...';

        callApi({
            action: 'register',
            year: year,
            className: className,
            studentId: studentId,
            name: name,
            password: password
        }).then(function (data) {
            showCustomAlert('가입 완료', data.message);
            document.getElementById('loginId').value = studentId;
            document.getElementById('loginName').value = name;
            switchAuthTab('login');
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
        }).then(function () {
            setDisabled(btn, false);
            btn.textContent = '가입하기';
        });
    }

    function applyStudentSessionData(data) {
        syncStudentDateInputs(data.activeDate || activeStudentDate);
        currentGroupInfo = data.groupInfo || { date: activeStudentDate, group: '', role: '', assignedQuestion: '' };
        classGroups = data.classGroups || [];
        classRepPresenters = data.repPresenters || [];
        myPeerEvals = data.myPeerEvals || {};
        peerStarDraft = {};
        if (data.minAiCount !== undefined) minAiCount = Number(data.minAiCount || 0);
        if (data.maxAiCount !== undefined) maxAiCount = Number(data.maxAiCount);
        aiUsedCount = Number(data.aiUsedCount || 0);

        chatHistory = [];
        var savedLogs = data.savedAiLogs || [];
        document.getElementById('chatBox').innerHTML = '';
        savedLogs.forEach(function (item) {
            chatHistory.push({ role: 'user', parts: [{ text: item.q }] });
            chatHistory.push({ role: 'model', parts: [{ text: item.a }] });
            appendChatMessage('user', item.q);
            appendChatMessage('ai', item.a);
        });

        updateStudentHeaderPills();
        updateAiCountUI();
        updateQuestionPermissionUI();
        renderClassroomLayout();
        renderPeerEvaluationUI();
    }

    function handleLogin() {
        var studentId = document.getElementById('loginId').value.trim();
        var name = document.getElementById('loginName').value.trim();
        var password = document.getElementById('loginPw').value.trim();

        if (!studentId || !name || !password) {
            showCustomAlert('입력 확인', '학번, 이름, 비밀번호를 모두 입력해 주세요.');
            return;
        }

        var btn = document.getElementById('btnLogin');
        setDisabled(btn, true);
        btn.textContent = '확인 중...';

        callApi({
            action: 'login',
            studentId: studentId,
            name: name,
            password: password,
            date: getLocalTodayStr()
        }).then(function (data) {
            currentStudent = data.student;
            if (currentStudent && currentStudent.className) {
                currentStudent.className = normalizeClassNum(currentStudent.className) || currentStudent.className;
            }
            minAiCount = (data.minAiCount !== undefined) ? Number(data.minAiCount) : 0;
            maxAiCount = (data.maxAiCount !== undefined) ? Number(data.maxAiCount) : 7;
            enterStudentView(data);
        }).catch(function (err) {
            showCustomAlert('로그인 실패', err.message);
        }).then(function () {
            setDisabled(btn, false);
            btn.textContent = '로그인';
        });
    }

    function handleAdminLogin() {
        callApi({
            action: 'adminLogin',
            password: document.getElementById('adminPw').value.trim()
        }).then(function () {
            document.getElementById('authSection').classList.add('hidden');
            document.getElementById('adminSection').classList.remove('hidden');
            if (!latestBackendConnected) {
                showCustomAlert(
                    '백엔드(Code.js) 새 버전 배포 안내',
                    '현재 Google Apps Script 웹 앱이 이전 버전 코드로 실행 중입니다.\n\nApps Script에 최신 Code.js를 저장한 뒤 [배포] > [배포 관리] > 연필 아이콘(수정) > 버전: [새 버전] > [배포]를 진행해 주세요.'
                );
            }
        }).catch(function (err) {
            showCustomAlert('접속 실패', err.message);
        });
    }

    // =========================================================================
    // 학생 화면 (조원 구성 · 수업 활동 · 질문 올리기 · 동료 평가)
    // =========================================================================
    function switchStudentTab(target) {
        document.querySelectorAll('[data-st-tab]').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-st-tab') === target);
        });
        document.getElementById('stGroupsTab').classList.toggle('hidden', target !== 'groups');
        document.getElementById('stWorkTab').classList.toggle('hidden', target !== 'work');
        document.getElementById('stQuestionTab').classList.toggle('hidden', target !== 'question');
        document.getElementById('stPeerTab').classList.toggle('hidden', target !== 'peer');
    }

    function updateStudentHeaderPills() {
        document.getElementById('stInfoPill').textContent =
            currentStudent.studentId + ' ' + currentStudent.name;
        document.getElementById('stGroupPill').textContent =
            currentGroupInfo.group ? (currentGroupInfo.group + '조') : '미배정';

        var rolePill = document.getElementById('stRolePill');
        rolePill.innerHTML = '역할: ' + formatRoleHtml(currentGroupInfo.role);
        rolePill.classList.toggle('pill-leader', isLeaderRole(currentGroupInfo.role));

        document.getElementById('aiPanelTitle').textContent = 'AI 도우미';
        document.getElementById('assignedQuestionBox').textContent =
            currentGroupInfo.assignedQuestion || '배정된 질문 없음';

        var stDocLink = document.getElementById('stDocLink');
        if (stDocLink) {
            var docUrl = (currentStudent && currentStudent.docUrl)
                || (currentStudent && currentStudent.docId ? ('https://docs.google.com/document/d/' + currentStudent.docId + '/edit') : '');
            if (docUrl) {
                stDocLink.href = docUrl;
                stDocLink.classList.remove('hidden');
            } else {
                stDocLink.href = '#';
                stDocLink.classList.add('hidden');
            }
        }
    }

    function updateQuestionPermissionUI() {
        var allowed = isLeaderRole(currentGroupInfo && currentGroupInfo.role);
        var noticeEl = document.getElementById('questionLockNotice');
        if (noticeEl) noticeEl.classList.toggle('hidden', allowed);
        setDisabled('qUnit', !allowed);
        setDisabled('qText1', !allowed);
        setDisabled('btnSubmitQuestion', !allowed);
    }

    function renderClassroomLayout() {
        renderRepBanner('stRepBanner', classRepPresenters, '오늘의 대표 발표자: 아직 추첨되지 않았습니다.');

        var grid = document.getElementById('classroomGrid');
        if (!classGroups || classGroups.length === 0) {
            grid.innerHTML = '<div style="grid-column:1/-1; text-align:center; color:#64748b; padding:32px 0;">해당 날짜에 편성된 조가 없습니다.</div>';
            return;
        }

        var byGroup = {};
        classGroups.forEach(function (m) {
            var g = String(m.group || '미배정');
            if (!byGroup[g]) byGroup[g] = [];
            byGroup[g].push(m);
        });

        var keys = Object.keys(byGroup).sort(function (a, b) { return Number(a) - Number(b); });
        grid.innerHTML = keys.map(function (gKey) {
            var members = byGroup[gKey];
            var isMyGroup = currentGroupInfo && String(currentGroupInfo.group) === gKey;
            var seatsHtml = members.map(function (m) {
                var isMe = currentStudent && String(m.studentId) === String(currentStudent.studentId);
                var isRep = isRepPresenter(classRepPresenters, m.studentId);
                var cardClasses = 'seat-card' + (isMe ? ' my-seat' : '') + (isRep ? ' rep-seat' : '');
                var repTagHtml = isRep ? '<div class="seat-rep-tag">👑 대표 발표자</div>' : '';
                return '<div class="' + cardClasses + '">'
                    + repTagHtml
                    + '<div class="seat-name">' + escapeHtml(m.name) + '</div>'
                    + '<div class="seat-id">' + escapeHtml(m.studentId) + '</div>'
                    + '<span class="seat-role">' + formatRoleHtml(m.role) + '</span>'
                    + '</div>';
            }).join('');

            return '<div class="group-desk-pod ' + (isMyGroup ? 'my-group' : '') + '">'
                + '<div class="pod-header"><span>' + escapeHtml(gKey) + '조</span><span>' + members.length + '명</span></div>'
                + '<div class="pod-seats">' + seatsHtml + '</div>'
                + '</div>';
        }).join('');
    }

    function renderPeerEvaluationUI() {
        var container = document.getElementById('peerEvalList');
        if (!currentGroupInfo || !currentGroupInfo.group) {
            container.innerHTML = '<div style="color:#64748b; padding:24px 0; text-align:center;">해당 날짜에 배정된 조가 없습니다.</div>';
            return;
        }

        var teammates = classGroups.filter(function (m) {
            return String(m.group) === String(currentGroupInfo.group) &&
                   String(m.studentId) !== String(currentStudent.studentId);
        });

        if (teammates.length === 0) {
            container.innerHTML = '<div style="color:#64748b; padding:24px 0; text-align:center;">평가할 같은 조원이 없습니다.</div>';
            return;
        }

        container.innerHTML = teammates.map(function (m) {
            var saved = myPeerEvals[m.studentId] || { rating: 0, comment: '' };
            var rating = peerStarDraft[m.studentId] || saved.rating || 0;
            peerStarDraft[m.studentId] = rating;

            var starsHtml = [1, 2, 3, 4, 5].map(function (n) {
                return '<button type="button" class="star-btn ' + (n <= rating ? 'active' : '') + '" '
                    + 'data-star-target="' + escapeHtml(m.studentId) + '" data-star-val="' + n + '">★</button>';
            }).join('');

            var statusPill = saved.rating > 0
                ? '<span class="pill" style="background:#dcfce7; color:#166534;">저장됨</span>'
                : '';

            return '<div class="peer-card">'
                + '<div class="peer-card-head">'
                + '  <div><strong>' + escapeHtml(m.studentId) + ' ' + escapeHtml(m.name) + '</strong> '
                + '  <span class="pill">' + formatRoleHtml(m.role) + '</span> ' + statusPill + '</div>'
                + '  <div class="star-group">' + starsHtml
                + '    <span class="star-score-label" id="starLabel_' + escapeHtml(m.studentId) + '">' + rating + ' / 5</span>'
                + '  </div>'
                + '</div>'
                + '<div class="form-group" style="margin-bottom:8px;">'
                + '  <label>특이사항 (필수)</label>'
                + '  <textarea id="peerComment_' + escapeHtml(m.studentId) + '" rows="2" placeholder="역할 수행에 대한 구체적인 평가를 입력하세요.">' + escapeHtml(saved.comment) + '</textarea>'
                + '</div>'
                + '<div style="text-align:right;">'
                + '  <button type="button" class="btn btn-primary btn-sm" '
                + '    data-peer-save="' + escapeHtml(m.studentId) + '" '
                + '    data-peer-name="' + escapeHtml(m.name) + '" '
                + '    data-peer-role="' + escapeHtml(m.role) + '">평가 저장</button>'
                + '</div>'
                + '</div>';
        }).join('');
    }

    function loadStudentSessionForDate(dateStr) {
        if (!currentStudent) return;
        syncStudentDateInputs(dateStr);
        callApi({
            action: 'getClassGroups',
            year: currentStudent.year,
            className: currentStudent.className,
            studentId: currentStudent.studentId,
            date: activeStudentDate
        }).then(function (data) {
            applyStudentSessionData(data);
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
        });
    }

    function enterStudentView(loginData) {
        document.getElementById('authSection').classList.add('hidden');
        document.getElementById('studentSection').classList.remove('hidden');
        document.getElementById('studentSideNav').classList.remove('hidden');

        applyStudentSessionData(loginData);
        switchStudentTab('work');

        document.getElementById('workEditor').innerHTML = '';
        savedRange = null;
    }

    function updateAiCountUI() {
        var remain = Math.max(0, maxAiCount - aiUsedCount);
        var pillText = 'AI ' + aiUsedCount + ' / ' + maxAiCount;
        var badgeText = '남은 질문 ' + remain + '회';

        if (minAiCount > 0 && minAiCount === maxAiCount) {
            pillText = 'AI ' + aiUsedCount + ' / ' + maxAiCount + '회';
            badgeText = '질문 횟수 ' + maxAiCount + '회 · 남은 질문 ' + remain + '회';
        } else if (minAiCount > 0) {
            pillText = 'AI ' + aiUsedCount + '회 (' + minAiCount + '~' + maxAiCount + '회)';
            badgeText = '최소 ' + minAiCount + '회 ~ 최대 ' + maxAiCount + '회 · 남은 질문 ' + remain + '회';
        }

        document.getElementById('stAiCountPill').textContent = pillText;
        document.getElementById('aiRemainBadge').textContent = badgeText;
        setDisabled('btnAiSend', remain <= 0);
    }

    // =========================================================================
    // 리치 에디터 (글 사이 다중 이미지 삽입 & 블록 파싱)
    // =========================================================================
    function saveEditorSelection() {
        var editor = document.getElementById('workEditor');
        var sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
            var range = sel.getRangeAt(0);
            if (editor.contains(range.commonAncestorContainer)) {
                savedRange = range.cloneRange();
            }
        }
    }

    function insertNodeAtCursor(node) {
        var editor = document.getElementById('workEditor');
        editor.focus();
        var sel = window.getSelection();
        var range = null;

        if (savedRange && editor.contains(savedRange.commonAncestorContainer)) {
            range = savedRange.cloneRange();
        } else if (sel && sel.rangeCount > 0 && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            range = sel.getRangeAt(0);
        } else {
            range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
        }

        range.deleteContents();
        range.insertNode(node);

        var afterBr = document.createElement('div');
        afterBr.innerHTML = '<br>';
        node.parentNode.insertBefore(afterBr, node.nextSibling);

        var newRange = document.createRange();
        newRange.setStart(afterBr, 0);
        newRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(newRange);
        savedRange = newRange.cloneRange();
    }

    function appendTextToEditor(text) {
        var editor = document.getElementById('workEditor');
        var div = document.createElement('div');
        div.textContent = text;
        editor.appendChild(div);
        var br = document.createElement('div');
        br.innerHTML = '<br>';
        editor.appendChild(br);
        editor.scrollTop = editor.scrollHeight;
    }

    function compressImageFile(file) {
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onload = function (ev) {
                var img = new Image();
                img.onload = function () {
                    var maxW = 1000;
                    var w = img.width;
                    var h = img.height;
                    if (w > maxW) {
                        h = Math.round(h * (maxW / w));
                        w = maxW;
                    }
                    var canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    var ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    var dataUrl = canvas.toDataURL('image/jpeg', 0.82);
                    resolve({
                        name: file.name,
                        mimeType: 'image/jpeg',
                        dataUrl: dataUrl,
                        base64: dataUrl.split(',')[1]
                    });
                };
                img.onerror = function () { reject(new Error('이미지 로드 실패')); };
                img.src = ev.target.result;
            };
            reader.onerror = function () { reject(new Error('파일 읽기 실패')); };
            reader.readAsDataURL(file);
        });
    }

    function createEditorImageBlock(imgObj) {
        var wrap = document.createElement('div');
        wrap.className = 'editor-img-block';
        wrap.setAttribute('contenteditable', 'false');
        wrap.setAttribute('data-img-name', imgObj.name);
        wrap.setAttribute('data-img-mime', imgObj.mimeType);
        wrap.setAttribute('data-img-base64', imgObj.base64);

        var img = document.createElement('img');
        img.src = imgObj.dataUrl;
        img.alt = imgObj.name;

        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'editor-img-del';
        delBtn.textContent = '×';
        delBtn.title = '이미지 삭제';
        delBtn.addEventListener('click', function () {
            wrap.remove();
        });

        wrap.appendChild(img);
        wrap.appendChild(delBtn);
        return wrap;
    }

    function handleImageFiles(e) {
        var files = Array.prototype.slice.call(e.target.files || []);
        if (!files.length) return;

        showLoading('이미지를 불러오는 중입니다...');
        var promiseChain = Promise.resolve();
        files.forEach(function (file) {
            if (!file.type || file.type.indexOf('image/') !== 0) return;
            promiseChain = promiseChain.then(function () {
                return compressImageFile(file).then(function (imgObj) {
                    var block = createEditorImageBlock(imgObj);
                    insertNodeAtCursor(block);
                });
            });
        });

        promiseChain.catch(function (err) {
            showCustomAlert('이미지 오류', err.message);
        }).then(function () {
            hideLoading();
            e.target.value = '';
        });
    }

    function extractEditorBlocks() {
        var editor = document.getElementById('workEditor');
        var blocks = [];
        var textBuffer = '';

        function flushText() {
            var cleaned = textBuffer.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
            if (cleaned) {
                blocks.push({ type: 'text', text: cleaned });
            }
            textBuffer = '';
        }

        function walk(node) {
            if (node.nodeType === 3) {
                textBuffer += node.nodeValue;
                return;
            }
            if (node.nodeType !== 1) return;

            if (node.classList && node.classList.contains('editor-img-block')) {
                flushText();
                blocks.push({
                    type: 'image',
                    name: node.getAttribute('data-img-name') || 'image.jpg',
                    mimeType: node.getAttribute('data-img-mime') || 'image/jpeg',
                    data: node.getAttribute('data-img-base64') || ''
                });
                return;
            }

            if (node.tagName === 'BR') {
                textBuffer += '\n';
                return;
            }

            var isBlock = (node.tagName === 'DIV' || node.tagName === 'P');
            if (isBlock && textBuffer && textBuffer.slice(-1) !== '\n') {
                textBuffer += '\n';
            }

            for (var i = 0; i < node.childNodes.length; i++) {
                walk(node.childNodes[i]);
            }

            if (isBlock && textBuffer && textBuffer.slice(-1) !== '\n') {
                textBuffer += '\n';
            }
        }

        walk(editor);
        flushText();
        return blocks;
    }

    // =========================================================================
    // AI 채팅, 문서 전송, 녹음, 질문 등록, 동료 평가
    // =========================================================================
    function appendChatMessage(sender, text) {
        var box = document.getElementById('chatBox');
        var div = document.createElement('div');
        div.className = 'msg ' + (sender === 'user' ? 'msg-user' : 'msg-ai');
        div.textContent = text;

        if (sender === 'ai') {
            var wrap = document.createElement('div');
            wrap.className = 'msg-apply-wrap';
            var btn = document.createElement('button');
            btn.className = 'btn btn-outline btn-sm';
            btn.textContent = '반영';
            btn.addEventListener('click', function () {
                appendTextToEditor(text);
            });
            wrap.appendChild(btn);
            div.appendChild(wrap);
        }

        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
    }

    function sendAiQuestion() {
        var input = document.getElementById('aiInput');
        var text = input.value.trim();
        if (!text) return;
        if (hasBlockedWord(text)) {
            showCustomAlert('입력 제한', '욕설, 비속어, 정치적·성적 표현은 사용할 수 없습니다.');
            return;
        }
        if (aiUsedCount >= maxAiCount) {
            var maxMsg = (minAiCount === maxAiCount)
                ? ('해당 날짜의 AI 질문 가능 횟수(' + maxAiCount + '회)를 모두 사용했습니다.')
                : ('해당 날짜의 AI 질문 가능 최대 횟수(' + maxAiCount + '회)를 모두 사용했습니다.');
            showCustomAlert('제한', maxMsg);
            return;
        }

        appendChatMessage('user', text);
        input.value = '';
        chatHistory.push({ role: 'user', parts: [{ text: text }] });

        var btn = document.getElementById('btnAiSend');
        btn.disabled = true;
        btn.textContent = '답변 중';

        callApi({
            action: 'aiChat',
            student: currentStudent,
            date: activeStudentDate,
            role: currentGroupInfo.role,
            assignedQuestion: currentGroupInfo.assignedQuestion,
            chatHistory: chatHistory
        }).then(function (data) {
            aiUsedCount = Number(data.usedCount || (aiUsedCount + 1));
            if (data.minAiCount !== undefined) minAiCount = Number(data.minAiCount);
            if (data.maxAiCount !== undefined) maxAiCount = Number(data.maxAiCount);
            chatHistory.push({ role: 'model', parts: [{ text: data.text }] });
            appendChatMessage('ai', data.text);
            updateAiCountUI();
        }).catch(function (err) {
            chatHistory.pop();
            showCustomAlert('AI 오류', err.message);
        }).then(function () {
            btn.textContent = '전송';
            updateAiCountUI();
        });
    }

    function handleSubmitWork() {
        var blocks = extractEditorBlocks();
        if (blocks.length === 0) {
            showCustomAlert('확인', '작성한 내용이 없습니다.');
            return;
        }

        if (aiUsedCount < minAiCount) {
            var minWorkMsg = (minAiCount === maxAiCount)
                ? ('오늘 수업은 AI 도우미에게 ' + minAiCount + '회 질문한 후 문서를 전송할 수 있습니다.\n(현재 ' + aiUsedCount + '회 질문함)')
                : ('오늘 수업은 AI 도우미에게 최소 ' + minAiCount + '회 이상 질문한 후 문서를 전송할 수 있습니다.\n(현재 ' + aiUsedCount + '회 / 최소 ' + minAiCount + '회 ~ 최대 ' + maxAiCount + '회)');
            showCustomAlert('AI 질문 횟수 확인', minWorkMsg);
            return;
        }

        var plainText = blocks
            .filter(function (b) { return b.type === 'text'; })
            .map(function (b) { return b.text; })
            .join('\n');

        if (hasBlockedWord(plainText)) {
            showCustomAlert('입력 제한', '욕설, 비속어, 정치적·성적 표현은 저장할 수 없습니다.');
            return;
        }

        var btn = document.getElementById('btnSubmitWork');
        btn.disabled = true;
        btn.textContent = '전송 중...';

        callApi({
            action: 'submitWork',
            student: currentStudent,
            date: activeStudentDate,
            group: currentGroupInfo.group,
            role: currentGroupInfo.role,
            assignedQuestion: currentGroupInfo.assignedQuestion,
            blocks: blocks,
            finalText: plainText
        }).then(function () {
            showCustomAlert('전송 완료', 'AI 대화 내용과 최종 편집 결과물이 구글 문서에 저장되었습니다.');
        }).catch(function (err) {
            showCustomAlert('저장 실패', err.message);
        }).then(function () {
            btn.disabled = false;
            btn.textContent = '문서 전송';
        });
    }

    function toggleRecording() {
        var btn = document.getElementById('btnRecToggle');
        if (isRecording && mediaRecorder) {
            mediaRecorder.stop();
            isRecording = false;
            btn.textContent = '저장 중...';
            btn.disabled = true;
            return;
        }

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showCustomAlert('오류', '마이크를 사용할 수 없는 환경입니다.');
            return;
        }

        navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
            audioChunks = [];
            mediaRecorder = new MediaRecorder(stream);
            mediaRecorder.ondataavailable = function (e) {
                if (e.data.size > 0) audioChunks.push(e.data);
            };
            mediaRecorder.onstop = function () {
                stream.getTracks().forEach(function (t) { t.stop(); });
                var blob = new Blob(audioChunks, { type: 'audio/webm' });
                var reader = new FileReader();
                reader.onloadend = function () {
                    var base64 = reader.result.split(',')[1];
                    callApi({
                        action: 'uploadAudio',
                        student: currentStudent,
                        date: activeStudentDate,
                        group: currentGroupInfo.group,
                        role: currentGroupInfo.role,
                        mimeType: 'audio/webm',
                        audioBase64: base64
                    }).then(function (data) {
                        showCustomAlert('발표 저장 완료', '음성과 텍스트가 문서에 기록되었습니다.');
                        if (data.transcript) {
                            appendTextToEditor('[발표]\n' + data.transcript);
                        }
                    }).catch(function (err) {
                        showCustomAlert('저장 실패', err.message);
                    }).then(function () {
                        btn.disabled = false;
                        btn.textContent = '🎙️ 발표 녹음';
                        btn.classList.remove('btn-danger');
                        btn.classList.add('btn-outline');
                    });
                };
                reader.readAsDataURL(blob);
            };
            mediaRecorder.start();
            isRecording = true;
            btn.textContent = '녹음 종료';
            btn.classList.remove('btn-outline');
            btn.classList.add('btn-danger');
        }).catch(function () {
            showCustomAlert('마이크 오류', '마이크 권한을 허용해 주세요.');
        });
    }

    function handleSubmitQuestion() {
        if (!isLeaderRole(currentGroupInfo && currentGroupInfo.role)) {
            showCustomAlert('권한 제한', '조장(발표자)만 질문을 올릴 수 있습니다.');
            return;
        }

        var unit = document.getElementById('qUnit').value.trim();
        var q1 = document.getElementById('qText1').value.trim();

        if (!unit || !q1) {
            showCustomAlert('확인', '단원과 질문을 입력해 주세요.');
            return;
        }

        if (hasBlockedWord(unit) || hasBlockedWord(q1)) {
            showCustomAlert('입력 제한', '욕설, 비속어, 정치적·성적 표현은 등록할 수 없습니다.');
            return;
        }

        callApi({
            action: 'submitQuestion',
            student: currentStudent,
            date: activeStudentDate,
            unit: unit,
            questions: [q1]
        }).then(function () {
            showCustomAlert('등록 완료', '질문이 저장되었습니다.');
            document.getElementById('qText1').value = '';
        }).catch(function (err) {
            showCustomAlert('등록 실패', err.message);
        });
    }

    function handleSavePeerEval(targetId, targetName, targetRole, btnEl) {
        var rating = Number(peerStarDraft[targetId] || 0);
        var commentEl = document.getElementById('peerComment_' + targetId);
        var comment = commentEl ? commentEl.value.trim() : '';

        if (rating < 1 || rating > 5) {
            showCustomAlert('확인', '별점(1~5점)을 선택해 주세요.');
            return;
        }
        if (!comment) {
            showCustomAlert('필수 입력', '특이사항을 반드시 입력해 주세요.');
            if (commentEl) commentEl.focus();
            return;
        }
        if (hasBlockedWord(comment)) {
            showCustomAlert('입력 제한', '욕설, 비속어, 정치적·성적 표현은 입력할 수 없습니다.');
            return;
        }

        btnEl.disabled = true;
        btnEl.textContent = '저장 중...';

        callApi({
            action: 'submitPeerEval',
            student: currentStudent,
            date: activeStudentDate,
            group: currentGroupInfo.group,
            targetStudentId: targetId,
            targetName: targetName,
            targetRole: targetRole,
            rating: rating,
            comment: comment
        }).then(function () {
            myPeerEvals[targetId] = { rating: rating, comment: comment };
            renderPeerEvaluationUI();
            showCustomAlert('저장 완료', targetName + ' 학생에 대한 동료 평가가 저장되었습니다.');
        }).catch(function (err) {
            showCustomAlert('저장 실패', err.message);
        }).then(function () {
            btnEl.disabled = false;
            btnEl.textContent = '평가 저장';
        });
    }

    // =========================================================================
    // 관리자 화면 (조 편성 · 관찰 기록 · 생기부)
    // =========================================================================
    function renderDateRecordsHTML(dateRecords) {
        if (!dateRecords || dateRecords.length === 0) {
            return '<div style="color:#64748b; padding:24px 0; text-align:center;">기록이 없습니다.</div>';
        }

        return dateRecords.map(function (rec) {
            var blocksHtml = '';

            if (rec.questions && rec.questions.length > 0) {
                blocksHtml += '<div class="rec-block"><span class="rec-label">질문</span>'
                    + rec.questions.map(function (q) {
                        return '<div class="rec-item">[' + escapeHtml(q.unit) + '] ' + escapeHtml(q.text) + '</div>';
                    }).join('') + '</div>';
            }

            if (rec.aiLogs && rec.aiLogs.length > 0) {
                blocksHtml += '<div class="rec-block"><span class="rec-label">AI 대화 (' + rec.aiLogs.length + '회)</span>'
                    + rec.aiLogs.map(function (log, idx) {
                        return '<div class="rec-item"><strong>Q' + (idx + 1) + '.</strong> ' + escapeHtml(log.q)
                            + '\n<strong>A' + (idx + 1) + '.</strong> ' + escapeHtml(log.a) + '</div>';
                    }).join('') + '</div>';
            }

            if (rec.works && rec.works.length > 0) {
                blocksHtml += '<div class="rec-block"><span class="rec-label">최종 결과물</span>'
                    + rec.works.map(function (w) {
                        var body = '';
                        if (w.finalText) body += escapeHtml(w.finalText);
                        if (w.attachments && w.attachments.length > 0) {
                            body += (body ? '\n' : '') + w.attachments.map(function (u, i) {
                                return '<a href="' + escapeHtml(u) + '" target="_blank" style="color:#4b3bbd;">이미지 ' + (i + 1) + '</a>';
                            }).join(' · ');
                        }
                        if (w.transcript) body += (body ? '\n' : '') + '<strong>[발표]</strong> ' + escapeHtml(w.transcript);
                        return '<div class="rec-item">' + body + '</div>';
                    }).join('') + '</div>';
            }

            if (rec.peerEvals && rec.peerEvals.length > 0) {
                blocksHtml += '<div class="rec-block"><span class="rec-label">동료 평가</span>'
                    + rec.peerEvals.map(function (pe) {
                        var stars = '★'.repeat(Math.max(0, Math.min(5, pe.rating))) + '☆'.repeat(Math.max(0, 5 - pe.rating));
                        return '<div class="rec-item"><strong>' + escapeHtml(pe.fromName) + '</strong> (' + escapeHtml(pe.targetRole) + ') '
                            + '<span style="color:#f59e0b;">' + stars + '</span> (' + pe.rating + '/5)\n'
                            + escapeHtml(pe.comment) + '</div>';
                    }).join('') + '</div>';
            }

            if (!blocksHtml && rec.docText) {
                blocksHtml = '<div class="rec-block"><span class="rec-label">구글 문서</span>'
                    + '<div class="rec-item">' + escapeHtml(rec.docText) + '</div></div>';
            }

            return '<div class="date-record-card">'
                + '<div class="date-record-head">' + escapeHtml(rec.date) + '</div>'
                + blocksHtml
                + '</div>';
        }).join('');
    }

    function renderObsHistoryList(observations) {
        var box = document.getElementById('obsHistoryList');
        if (!observations || observations.length === 0) {
            box.innerHTML = '<div style="color:#64748b; font-size:0.88em; padding:10px 0;">작성된 관찰 기록이 없습니다.</div>';
            return;
        }
        box.innerHTML = observations.map(function (o) {
            return '<div class="obs-item">'
                + '  <div>'
                + '    <div class="obs-item-meta">' + escapeHtml(o.date) + ' · 수준: ' + escapeHtml(o.level) + '</div>'
                + '    <div class="obs-item-note">' + escapeHtml(o.note) + '</div>'
                + '  </div>'
                + '  <button type="button" class="row-del-btn" data-del-obs-row="' + o.rowIndex + '" title="삭제">×</button>'
                + '</div>';
        }).join('');
    }

    function loadAdminClassData() {
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        var dateStr = document.getElementById('admDate').value || getLocalTodayStr();

        if (!year || !className) {
            showCustomAlert('확인', '학년도와 반(전체 또는 숫자)을 입력해 주세요.');
            return Promise.resolve(false);
        }

        document.getElementById('admClass').value = className;
        document.getElementById('obsDateInput').value = dateStr;

        return callApi({
            action: 'adminGetClassData',
            year: year,
            className: className,
            date: dateStr
        }).then(function (data) {
            adminLoadedKey = year + '|' + className + '|' + dateStr;
            adminStudents = data.students || [];
            adminCurrentGroups = data.currentGroups || [];
            adminRepPresenters = data.repPresenters || [];
            adminAiLimit = data.aiLimit || { minCount: 0, maxCount: 7, configured: false };
            updateAdminAiLimitBtnUI();

            var pill = document.getElementById('admCountPill');
            pill.textContent = '학생 ' + adminStudents.length + '명';
            pill.classList.remove('hidden');

            updateRepPickCountOptions(adminCurrentGroups);
            renderAdminGroups(adminCurrentGroups, adminStudents, adminRepPresenters);
            populateAdminStudentSelects(adminStudents);

            if (adminStudents.length > 0) {
                loadStudentDetailsForTab('obs', 0, true);
                loadStudentDetailsForTab('saengibu', 0, true);
            } else {
                document.getElementById('obsStudentRecords').innerHTML = '<div style="color:#64748b; padding:24px 0; text-align:center;">등록된 학생이 없습니다.</div>';
                document.getElementById('sbStudentRecords').innerHTML = '<div style="color:#64748b; padding:24px 0; text-align:center;">등록된 학생이 없습니다.</div>';
                document.getElementById('obsHistoryList').innerHTML = '<div style="color:#64748b; font-size:0.88em; padding:10px 0;">기록 없음</div>';
            }
            return true;
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
            return false;
        });
    }

    function populateAdminStudentSelects(students) {
        var isAllMode = isAllClassesVal(document.getElementById('admClass').value);
        var opts = students.map(function (s, idx) {
            var prefix = (isAllMode && s.className) ? ('[' + escapeHtml(s.className) + '] ') : '';
            return '<option value="' + idx + '">' + prefix + escapeHtml(s.studentId) + ' ' + escapeHtml(s.name) + '</option>';
        }).join('');
        document.getElementById('obsStudentSelect').innerHTML = opts;
        document.getElementById('sbStudentSelect').innerHTML = opts;
    }

    function loadStudentDetailsForTab(tabType, studentIdx, isSilent) {
        var st = adminStudents[studentIdx];
        var recordsBox = document.getElementById(tabType === 'obs' ? 'obsStudentRecords' : 'sbStudentRecords');
        var docLink = document.getElementById(tabType === 'obs' ? 'obsDocLink' : 'sbDocLink');

        if (!st) {
            recordsBox.innerHTML = '<div style="color:#64748b; padding:24px 0; text-align:center;">학생을 선택해 주세요.</div>';
            docLink.classList.add('hidden');
            return;
        }

        recordsBox.innerHTML = '<div style="color:#64748b; padding:24px 0; text-align:center;">불러오는 중...</div>';

        callApi({
            action: 'adminGetStudentRecords',
            student: st
        }, { silent: !!isSilent }).then(function (data) {
            recordsBox.innerHTML = renderDateRecordsHTML(data.dateRecords || []);
            if (data.docUrl) {
                docLink.href = data.docUrl;
                docLink.classList.remove('hidden');
            } else {
                docLink.classList.add('hidden');
            }
            if (tabType === 'obs') {
                renderObsHistoryList(data.observations || []);
            }
        }).catch(function (err) {
            recordsBox.innerHTML = '<div style="color:#dc2626; padding:20px 0; text-align:center;">' + escapeHtml(err.message) + '</div>';
        });
    }

    function updateAdminAiLimitBtnUI() {
        var btn = document.getElementById('btnOpenAiLimit');
        if (!btn) return;
        if (adminAiLimit && adminAiLimit.configured) {
            var rangeStr = (adminAiLimit.minCount === adminAiLimit.maxCount)
                ? (adminAiLimit.minCount + '회')
                : (adminAiLimit.minCount + '~' + adminAiLimit.maxCount + '회');
            btn.textContent = 'AI 질문 횟수 (' + rangeStr + ')';
        } else {
            btn.textContent = 'AI 질문 횟수';
        }
    }

    function refreshAiLimitModalTargetInfo() {
        var infoEl = document.getElementById('aiLimitTargetInfo');
        if (!infoEl) return;
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        if (year && className && !isAllClassesVal(className)) {
            infoEl.textContent = '적용 대상: 학년도 ' + year + ' · 반 ' + className;
        } else if (year) {
            infoEl.textContent = '적용 대상: 학년도 ' + year + ' (전체)';
        } else {
            infoEl.textContent = '적용 대상: 전체';
        }
    }

    function fetchAiLimitForModal(dateStr, isSilent) {
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        callApi({
            action: 'adminGetAiLimit',
            year: year,
            className: isAllClassesVal(className) ? '' : className,
            date: dateStr
        }, { silent: !!isSilent }).then(function (data) {
            if (data && data.aiLimit) {
                document.getElementById('aiMinCountInput').value = data.aiLimit.minCount;
                document.getElementById('aiMaxCountInput').value = data.aiLimit.maxCount;
                if (dateStr === (document.getElementById('admDate').value || getLocalTodayStr())) {
                    adminAiLimit = data.aiLimit;
                    updateAdminAiLimitBtnUI();
                }
            }
        }).catch(function () {});
    }

    function openAiLimitModal() {
        var modal = document.getElementById('aiLimitModal');
        var dateStr = document.getElementById('admDate').value || getLocalTodayStr();
        document.getElementById('aiLimitDateInput').value = dateStr;
        document.getElementById('aiMinCountInput').value = adminAiLimit ? adminAiLimit.minCount : 0;
        document.getElementById('aiMaxCountInput').value = adminAiLimit ? adminAiLimit.maxCount : 7;
        refreshAiLimitModalTargetInfo();
        modal.style.display = 'flex';
        fetchAiLimitForModal(dateStr);
    }

    function handleSaveAiLimit() {
        var dateStr = document.getElementById('aiLimitDateInput').value || document.getElementById('admDate').value || getLocalTodayStr();
        var year = document.getElementById('admYear').value.trim();
        var rawAdmClass = normalizeAdminClassInput(document.getElementById('admClass').value);
        var className = isAllClassesVal(rawAdmClass) ? '' : rawAdmClass;
        var minRaw = String(document.getElementById('aiMinCountInput').value || '').trim();
        var maxRaw = String(document.getElementById('aiMaxCountInput').value || '').trim();

        if (!/^\d+$/.test(minRaw) || !/^\d+$/.test(maxRaw)) {
            showCustomAlert('입력 확인', '최소 횟수와 최대 횟수에 0 이상의 숫자(정수)를 입력해 주세요.');
            return;
        }

        var minVal = parseInt(minRaw, 10);
        var maxVal = parseInt(maxRaw, 10);

        if (minVal > maxVal) {
            showCustomAlert('입력 확인', '최소 횟수는 최대 횟수보다 클 수 없습니다.');
            return;
        }

        var btn = document.getElementById('btnSaveAiLimit');
        setDisabled(btn, true);
        btn.textContent = '저장 중...';

        callApi({
            action: 'adminSaveAiLimit',
            date: dateStr,
            year: year,
            className: className,
            minCount: minVal,
            maxCount: maxVal
        }).then(function (data) {
            if (dateStr === (document.getElementById('admDate').value || getLocalTodayStr())) {
                adminAiLimit = data.aiLimit || { minCount: minVal, maxCount: maxVal, configured: true };
                updateAdminAiLimitBtnUI();
            }
            document.getElementById('aiLimitModal').style.display = 'none';
            var desc = (minVal === maxVal)
                ? (minVal + '회만 질문 가능')
                : ('최소 ' + minVal + '회 ~ 최대 ' + maxVal + '회 질문 가능');
            showCustomAlert('설정 완료', '[' + dateStr + '] AI 질문 가능 횟수가 저장되었습니다.\n(' + desc + ')');
        }).catch(function (err) {
            var msg = String(err.message || '');
            if (msg.indexOf('알 수 없는 요청') !== -1) {
                showCustomAlert(
                    '백엔드 배포 업데이트 필요',
                    'Google Apps Script에 최신 Code.js가 아직 새 버전으로 배포되지 않았습니다.\n\n[배포] > [배포 관리] > 연필 아이콘(수정) > 버전: [새 버전] 선택 후 [배포]를 진행해 주세요.'
                );
            } else {
                showCustomAlert('저장 실패', msg);
            }
        }).then(function () {
            setDisabled(btn, false);
            btn.textContent = '저장';
        });
    }

    function updateRepPickCountOptions(groups) {
        var sel = document.getElementById('repPickCount');
        var btn = document.getElementById('btnPickRep');
        if (!sel || !btn) return;

        var leaders = (groups || []).filter(function (g) { return isLeaderRole(g.role); });
        var maxCount = leaders.length > 0 ? leaders.length : (groups && groups.length > 0 ? groups.length : 5);
        var prevVal = Number(sel.value) || 1;

        var opts = [];
        for (var i = 1; i <= maxCount; i++) {
            opts.push('<option value="' + i + '">' + i + '명</option>');
        }
        sel.innerHTML = opts.join('');
        sel.value = String(Math.min(prevVal, maxCount));

        setDisabled(sel, false);
        setDisabled(btn, false);
    }

    function renderAdminGroups(groups, students, repPresenters) {
        var tbody = document.getElementById('admGroupBody');
        var isAllMode = isAllClassesVal(document.getElementById('admClass').value);

        if (groups && groups.length > 0) {
            renderRepBanner(
                'admRepBanner',
                repPresenters,
                '오늘의 대표 발표자: 추첨 전 ([🎲 대표 발표자 뽑기] 버튼을 눌러 선정하세요)',
                isAllMode
            );
            tbody.innerHTML = groups.map(function (g) {
                var isRep = isRepPresenter(repPresenters, g.studentId, g.className);
                var groupLabel = (isAllMode && g.className)
                    ? ('(' + escapeHtml(g.className) + ') ' + escapeHtml(g.group) + '조')
                    : (escapeHtml(g.group) + '조');
                return '<tr class="' + (isRep ? 'rep-row' : '') + '">'
                    + '<td><strong>' + groupLabel + '</strong></td>'
                    + '<td>' + escapeHtml(g.studentId) + '</td>'
                    + '<td>' + escapeHtml(g.name) + (isRep ? ' <span class="rep-badge">👑 대표 발표자</span>' : '') + '</td>'
                    + '<td>' + formatRoleHtml(g.role) + '</td>'
                    + '<td style="text-align:left;">' + escapeHtml(g.assignedQuestion || '-') + '</td>'
                    + '</tr>';
            }).join('');
            return;
        }

        renderRepBanner('admRepBanner', [], '오늘의 대표 발표자: 조 편성 후 추첨할 수 있습니다.', isAllMode);

        if (students && students.length > 0) {
            tbody.innerHTML = students.map(function (s) {
                var unassignedLabel = (isAllMode && s.className)
                    ? ('미배정 (' + escapeHtml(s.className) + ')')
                    : '미배정';
                return '<tr>'
                    + '<td style="color:#64748b;">' + unassignedLabel + '</td>'
                    + '<td>' + escapeHtml(s.studentId) + '</td>'
                    + '<td>' + escapeHtml(s.name) + '</td>'
                    + '<td style="color:#64748b;">-</td>'
                    + '<td style="text-align:left; color:#64748b;">' + (isAllMode ? '특정 반을 선택해 조를 편성하세요' : '[조원 순환] 또는 [역할 순환]을 눌러 편성하세요') + '</td>'
                    + '</tr>';
            }).join('');
            return;
        }

        tbody.innerHTML = '<tr><td colspan="5">등록된 학생이 없습니다.</td></tr>';
    }

    function openQuestionAssignModal() {
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        var dateStr = document.getElementById('admDate').value || getLocalTodayStr();

        if (!year || !className) {
            showCustomAlert('확인', '상단에서 학년도와 반(예: 1)을 먼저 입력해 주세요.');
            return;
        }
        if (isAllClassesVal(className)) {
            showCustomAlert('확인', '질문 배정은 특정 반(예: 1)을 선택한 뒤 진행해 주세요.');
            return;
        }

        document.getElementById('admClass').value = className;
        var modal = document.getElementById('questionAssignModal');
        var metaEl = document.getElementById('qAssignModalMeta');
        var listEl = document.getElementById('dateQuestionList');
        metaEl.textContent = '선택 날짜: ' + dateStr + ' · 학년도 ' + year + ' · 반 ' + className;
        listEl.innerHTML = '<div style="color:#64748b; text-align:center; padding:24px 0;">불러오는 중...</div>';
        setDisabled('btnConfirmQuestionAssign', true);
        modal.style.display = 'flex';

        callApi({
            action: 'adminGetDateQuestions',
            year: year,
            className: className,
            date: dateStr
        }).then(function (data) {
            var qs = data.questions || [];
            if (qs.length === 0) {
                listEl.innerHTML = '<div style="color:#64748b; text-align:center; padding:24px 0;">선택한 날짜(' + escapeHtml(dateStr) + ')에 올라온 질문이 없습니다.</div>';
                setDisabled('btnConfirmQuestionAssign', true);
                return;
            }

            listEl.innerHTML = qs.map(function (q, idx) {
                var authorInfo = escapeHtml(q.studentId) + ' ' + escapeHtml(q.name)
                    + (q.authorGroup ? (' (' + escapeHtml(q.authorGroup) + '조)') : '');
                var statusBadge = q.assignedGroup
                    ? '<span class="pill" style="background:#dcfce7; color:#166534; font-size:0.76rem; padding:2px 8px;">' + escapeHtml(q.assignedGroup) + ' 배정됨</span>'
                    : '<span class="pill" style="font-size:0.76rem; padding:2px 8px;">대기</span>';
                return '<div class="modal-q-item">'
                    + '<div class="modal-q-meta">'
                    + '  <span><strong>#' + (idx + 1) + '</strong> · 작성자: ' + authorInfo + '</span>'
                    + statusBadge
                    + '</div>'
                    + '<div><strong>[' + escapeHtml(q.unit) + ']</strong> ' + escapeHtml(q.text) + '</div>'
                    + '</div>';
            }).join('');
            setDisabled('btnConfirmQuestionAssign', false);
        }).catch(function (err) {
            var msg = String(err.message || '');
            if (msg.indexOf('알 수 없는 요청') !== -1) {
                listEl.innerHTML = '<div style="color:#dc2626; text-align:center; padding:18px 0;">Google Apps Script에 최신 Code.js를 새 버전으로 배포해 주세요.</div>';
            } else {
                listEl.innerHTML = '<div style="color:#dc2626; text-align:center; padding:18px 0;">' + escapeHtml(msg) + '</div>';
            }
            setDisabled('btnConfirmQuestionAssign', true);
        });
    }

    function handleConfirmQuestionAssign() {
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        var dateStr = document.getElementById('admDate').value || getLocalTodayStr();

        if (!year || !className || isAllClassesVal(className)) {
            showCustomAlert('확인', '질문 배정은 특정 반(예: 1)을 선택한 뒤 진행해 주세요.');
            return;
        }

        callApi({
            action: 'adminAssignQuestions',
            year: year,
            className: className,
            date: dateStr
        }).then(function (data) {
            adminCurrentGroups = data.currentGroups || [];
            adminLoadedKey = year + '|' + className + '|' + dateStr;
            renderAdminGroups(adminCurrentGroups, adminStudents, adminRepPresenters);
            document.getElementById('questionAssignModal').style.display = 'none';
            showCustomAlert('배정 완료', dateStr + ' 질문이 각 조에 배정되었습니다.');
        }).catch(function (err) {
            showCustomAlert('배정 실패', err.message);
        });
    }

    function assignGroups(mode) {
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        var dateStr = document.getElementById('admDate').value || getLocalTodayStr();

        if (!year || !className) {
            showCustomAlert('확인', '학년도와 반(예: 1)을 먼저 입력해 주세요.');
            return;
        }
        if (isAllClassesVal(className)) {
            showCustomAlert('확인', '조 편성은 특정 반(예: 1)을 선택한 뒤 진행해 주세요.');
            return;
        }
        document.getElementById('admClass').value = className;

        callApi({
            action: 'adminAssignGroups',
            year: year,
            className: className,
            date: dateStr,
            mode: mode
        }).then(function (data) {
            adminLoadedKey = year + '|' + className + '|' + dateStr;
            adminCurrentGroups = data.currentGroups || [];
            adminRepPresenters = data.repPresenters || [];
            updateRepPickCountOptions(adminCurrentGroups);
            renderAdminGroups(adminCurrentGroups, adminStudents, adminRepPresenters);
            showCustomAlert('완료', dateStr + ' 조 편성이 저장되었습니다.');
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
        });
    }

    function switchRepModalMode(mode) {
        document.querySelectorAll('[data-rep-mode]').forEach(function (btn) {
            btn.classList.toggle('active', btn.getAttribute('data-rep-mode') === mode);
        });
        document.getElementById('repManualPane').classList.toggle('hidden', mode !== 'manual');
        document.getElementById('repAutoPane').classList.toggle('hidden', mode !== 'auto');
    }

    function populateRepManualCandidates(groups, repPresenters) {
        var listEl = document.getElementById('repManualList');
        if (!listEl) return;

        var candidates = (groups || []).filter(function (g) { return isLeaderRole(g.role); });
        if (candidates.length === 0) candidates = (groups || []).slice();
        candidates.sort(function (a, b) { return Number(a.group) - Number(b.group); });

        listEl.innerHTML = candidates.map(function (c) {
            var checked = isRepPresenter(repPresenters, c.studentId, c.className) ? 'checked' : '';
            return '<label class="rep-cand-label">'
                + '<input type="checkbox" name="repManualCheck" value="' + escapeHtml(c.studentId) + '" ' + checked + ' />'
                + '<span><strong>' + escapeHtml(c.group) + '조</strong> · '
                + escapeHtml(c.studentId) + ' ' + escapeHtml(c.name)
                + ' <span class="pill" style="font-size:0.76rem; padding:2px 8px; margin-left:4px;">' + formatRoleHtml(c.role) + '</span></span>'
                + '</label>';
        }).join('');
    }

    function openRepPickModal() {
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        var dateStr = document.getElementById('admDate').value || getLocalTodayStr();

        if (!year || !className) {
            showCustomAlert('확인', '상단에서 학년도와 반(예: 1)을 입력한 뒤 [불러오기]를 눌러 주세요.');
            return;
        }
        if (isAllClassesVal(className)) {
            showCustomAlert('확인', '대표 발표자 뽑기는 특정 반(예: 1)을 선택한 뒤 진행해 주세요.');
            return;
        }
        document.getElementById('admClass').value = className;

        function showModalIfReady() {
            if (!adminCurrentGroups || adminCurrentGroups.length === 0) {
                showCustomAlert(
                    '조 편성 필요',
                    '해당 날짜(' + dateStr + ')에 편성된 조가 없습니다.\n먼저 [조원 순환] 또는 [역할 순환] 버튼을 눌러 조를 편성해 주세요.'
                );
                return;
            }
            updateRepPickCountOptions(adminCurrentGroups);
            populateRepManualCandidates(adminCurrentGroups, adminRepPresenters);
            switchRepModalMode('manual');
            document.getElementById('repPickModal').style.display = 'flex';
        }

        var targetKey = year + '|' + className + '|' + dateStr;
        if (adminLoadedKey !== targetKey || !adminCurrentGroups || adminCurrentGroups.length === 0) {
            loadAdminClassData().then(function (loaded) {
                if (!loaded) return;
                showModalIfReady();
            });
            return;
        }

        showModalIfReady();
    }

    function handleConfirmManualRep() {
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        var dateStr = document.getElementById('admDate').value || getLocalTodayStr();

        var checkedEls = document.querySelectorAll('input[name="repManualCheck"]:checked');
        var selectedIds = Array.prototype.slice.call(checkedEls).map(function (el) { return el.value; });

        if (selectedIds.length === 0) {
            showCustomAlert('선택 확인', '대표 발표자로 선정할 발표자를 1명 이상 선택해 주세요.');
            return;
        }

        var btn = document.getElementById('btnConfirmManualRep');
        setDisabled(btn, true);

        callApi({
            action: 'adminPickRepPresenter',
            mode: 'manual',
            selectedIds: selectedIds,
            year: year,
            className: className,
            date: dateStr
        }).then(function (data) {
            adminRepPresenters = data.repPresenters || [];
            renderAdminGroups(adminCurrentGroups, adminStudents, adminRepPresenters);
            document.getElementById('repPickModal').style.display = 'none';

            var summary = adminRepPresenters.map(function (r) {
                return '[' + r.group + '조] ' + r.studentId + ' ' + r.name;
            }).join(', ');
            showCustomAlert('대표 발표자 선정 완료', '오늘의 대표 발표자:\n' + summary);
        }).catch(function (err) {
            var msg = String(err.message || '');
            if (msg.indexOf('알 수 없는 요청') !== -1) {
                showCustomAlert(
                    '백엔드 배포 업데이트 필요',
                    'Google Apps Script에 최신 Code.js가 아직 새 버전으로 배포되지 않았습니다.\n\n[배포] > [배포 관리] > 연필 아이콘(수정) > 버전: [새 버전] 선택 후 [배포]를 진행해 주세요.'
                );
            } else {
                showCustomAlert('선정 실패', msg);
            }
        }).then(function () {
            setDisabled(btn, false);
        });
    }

    function handleConfirmAutoRep() {
        var year = document.getElementById('admYear').value.trim();
        var className = normalizeAdminClassInput(document.getElementById('admClass').value);
        var dateStr = document.getElementById('admDate').value || getLocalTodayStr();
        var count = Number(document.getElementById('repPickCount').value) || 1;

        document.getElementById('repPickModal').style.display = 'none';
        executeRepPresenterDraw(year, className, dateStr, count);
    }

    function executeRepPresenterDraw(year, className, dateStr, count) {
        var btn = document.getElementById('btnPickRep');
        var bannerEl = document.getElementById('admRepBanner');
        var candidates = adminCurrentGroups.filter(function (g) { return isLeaderRole(g.role); });
        if (candidates.length === 0) candidates = adminCurrentGroups.slice();

        setDisabled(btn, true);
        if (btn) btn.textContent = '🎲 추첨 중...';

        var rollTimer = null;
        if (bannerEl && candidates.length > 0) {
            bannerEl.className = 'rep-presenter-banner';
            rollTimer = setInterval(function () {
                var sample = candidates[Math.floor(Math.random() * candidates.length)];
                bannerEl.innerHTML = '<span class="rep-banner-title">🎲 랜덤 뽑기 진행 중...</span>'
                    + '<div class="rep-chip-list"><span class="rep-chip">'
                    + escapeHtml(sample.group) + '조 · ' + escapeHtml(sample.studentId) + ' ' + escapeHtml(sample.name)
                    + '</span></div>';
            }, 90);
        }

        showLoading('오늘의 대표 발표자를 추첨하는 중입니다...');
        var minDelay = new Promise(function (resolve) { setTimeout(resolve, 700); });
        var apiReq = callApi({
            action: 'adminPickRepPresenter',
            mode: 'auto',
            year: year,
            className: className,
            date: dateStr,
            count: count
        }, { silent: true });

        Promise.all([apiReq, minDelay]).then(function (results) {
            hideLoading();
            if (rollTimer) clearInterval(rollTimer);
            var data = results[0];
            adminRepPresenters = data.repPresenters || [];
            renderAdminGroups(adminCurrentGroups, adminStudents, adminRepPresenters);

            var summary = adminRepPresenters.map(function (r) {
                return '[' + r.group + '조] ' + r.studentId + ' ' + r.name;
            }).join(', ');
            showCustomAlert('대표 발표자 선정 완료', '오늘의 대표 발표자:\n' + summary);
        }).catch(function (err) {
            hideLoading();
            if (rollTimer) clearInterval(rollTimer);
            renderAdminGroups(adminCurrentGroups, adminStudents, adminRepPresenters);
            var msg = String(err.message || '');
            if (msg.indexOf('알 수 없는 요청') !== -1) {
                showCustomAlert(
                    '백엔드 배포 업데이트 필요',
                    'Google Apps Script에 최신 Code.js가 아직 새 버전으로 배포되지 않았습니다.\n\n[배포] > [배포 관리] > 연필 아이콘(수정) > 버전: [새 버전] 선택 후 [배포]를 진행해 주세요.'
                );
            } else {
                showCustomAlert('추첨 실패', msg);
            }
        }).then(function () {
            setDisabled(btn, false);
            if (btn) btn.textContent = '🎲 대표 발표자 뽑기';
        });
    }

    function handleAddObservation() {
        var idx = Number(document.getElementById('obsStudentSelect').value);
        var st = adminStudents[idx];
        if (!st) {
            showCustomAlert('확인', '학생을 선택해 주세요.');
            return;
        }
        var dateStr = document.getElementById('obsDateInput').value || getLocalTodayStr();
        var level = document.getElementById('obsLevelInput').value;
        var note = document.getElementById('obsNoteInput').value.trim();

        if (!note) {
            showCustomAlert('확인', '특이사항을 입력해 주세요.');
            return;
        }

        var btn = document.getElementById('btnAddObs');
        btn.disabled = true;
        btn.textContent = '저장 중...';

        callApi({
            action: 'adminSaveObservation',
            year: st.year,
            className: st.className,
            studentId: st.studentId,
            name: st.name,
            date: dateStr,
            level: level,
            note: note
        }).then(function () {
            document.getElementById('obsNoteInput').value = '';
            loadStudentDetailsForTab('obs', idx);
            showCustomAlert('저장 완료', st.name + ' 관찰 기록이 추가되었습니다.');
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
        }).then(function () {
            btn.disabled = false;
            btn.textContent = '관찰 추가';
        });
    }

    function handleDeleteObservation(rowIndex) {
        var idx = Number(document.getElementById('obsStudentSelect').value);
        callApi({
            action: 'adminDeleteObservation',
            rowIndex: rowIndex
        }).then(function () {
            loadStudentDetailsForTab('obs', idx);
        }).catch(function (err) {
            showCustomAlert('삭제 실패', err.message);
        });
    }

    function generateSaengibu() {
        var idx = Number(document.getElementById('sbStudentSelect').value);
        var st = adminStudents[idx];
        if (!st) {
            showCustomAlert('확인', '학생을 선택해 주세요.');
            return;
        }

        var btn = document.getElementById('btnGenSaengibu');
        btn.disabled = true;
        btn.textContent = '생성 중...';

        callApi({
            action: 'adminGenerateSaengibu',
            student: st,
            rubric: document.getElementById('sbRubric').value.trim()
        }).then(function (data) {
            document.getElementById('sbOutput').value = data.text;
        }).catch(function (err) {
            showCustomAlert('생성 실패', err.message);
        }).then(function () {
            btn.disabled = false;
            btn.textContent = '문구 생성';
        });
    }

    // =========================================================================
    // 초기화
    // =========================================================================
    function initApp() {
        loadMeta();

        // 인증 탭
        document.querySelectorAll('[data-auth-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchAuthTab(btn.getAttribute('data-auth-tab'));
            });
        });

        document.getElementById('btnGoRegister').addEventListener('click', function () {
            switchAuthTab('register');
        });
        document.getElementById('btnBackToLogin').addEventListener('click', function () {
            switchAuthTab('login');
        });

        document.getElementById('regYear').addEventListener('input', function (e) {
            updateClassDatalist(e.target.value.trim());
        });
        document.getElementById('admYear').addEventListener('input', function (e) {
            updateClassDatalist(e.target.value.trim());
        });

        // 회원가입 반 입력란: 숫자만 입력 가능
        var regClassEl = document.getElementById('regClass');
        if (regClassEl) {
            regClassEl.addEventListener('input', function (e) {
                var digits = e.target.value.replace(/[^0-9]/g, '');
                if (e.target.value !== digits) {
                    e.target.value = digits;
                }
            });
        }

        // 관리자 반 입력란: 포커스 시 전체 선택하여 '전체' 또는 반 번호를 바로 고를 수 있게 처리
        var admClassEl = document.getElementById('admClass');
        if (admClassEl) {
            admClassEl.addEventListener('focus', function () {
                this.select();
            });
        }

        document.getElementById('btnRegister').addEventListener('click', handleRegister);
        document.getElementById('btnLogin').addEventListener('click', handleLogin);
        document.getElementById('btnAdminLogin').addEventListener('click', handleAdminLogin);

        // 학생 날짜 변경 시 모든 날짜 입력 동기화 및 해당 날짜 회차 불러오기
        document.querySelectorAll('.st-date-sync').forEach(function (el) {
            el.addEventListener('change', function (e) {
                loadStudentSessionForDate(e.target.value);
            });
        });

        // 학생 왼쪽 호버 메뉴
        document.querySelectorAll('[data-st-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchStudentTab(btn.getAttribute('data-st-tab'));
            });
        });

        document.getElementById('btnRefreshGroups').addEventListener('click', function () {
            loadStudentSessionForDate(activeStudentDate);
        });

        document.getElementById('btnLogout').addEventListener('click', function () {
            currentStudent = null;
            classGroups = [];
            classRepPresenters = [];
            myPeerEvals = {};
            var stDocLink = document.getElementById('stDocLink');
            if (stDocLink) {
                stDocLink.href = '#';
                stDocLink.classList.add('hidden');
            }
            document.getElementById('studentSection').classList.add('hidden');
            document.getElementById('studentSideNav').classList.add('hidden');
            document.getElementById('authSection').classList.remove('hidden');
            switchAuthTab('login');
        });

        // AI 및 리치 에디터
        document.getElementById('btnAiSend').addEventListener('click', sendAiQuestion);
        document.getElementById('aiInput').addEventListener('keypress', function (e) {
            if (e.key === 'Enter') sendAiQuestion();
        });

        var editor = document.getElementById('workEditor');
        ['keyup', 'mouseup', 'input', 'focus'].forEach(function (evt) {
            editor.addEventListener(evt, saveEditorSelection);
        });
        ['paste', 'copy', 'cut', 'drop'].forEach(function (evt) {
            editor.addEventListener(evt, function (e) {
                e.preventDefault();
                showCustomAlert('제한', '직접 입력하거나 AI [반영] 버튼을 사용해 주세요.');
            });
        });

        document.getElementById('btnAttachImage').addEventListener('click', function () {
            document.getElementById('imageInput').click();
        });
        document.getElementById('imageInput').addEventListener('change', handleImageFiles);
        document.getElementById('btnRecToggle').addEventListener('click', toggleRecording);
        document.getElementById('btnSubmitWork').addEventListener('click', handleSubmitWork);
        document.getElementById('btnSubmitQuestion').addEventListener('click', handleSubmitQuestion);

        // 동료 평가 별점 클릭 & 저장
        document.getElementById('peerEvalList').addEventListener('click', function (e) {
            var starBtn = e.target.closest('button[data-star-target]');
            if (starBtn) {
                var targetId = starBtn.getAttribute('data-star-target');
                var val = Number(starBtn.getAttribute('data-star-val'));
                peerStarDraft[targetId] = val;

                document.querySelectorAll('button[data-star-target="' + targetId + '"]').forEach(function (b) {
                    b.classList.toggle('active', Number(b.getAttribute('data-star-val')) <= val);
                });
                var lbl = document.getElementById('starLabel_' + targetId);
                if (lbl) lbl.textContent = val + ' / 5';
                return;
            }

            var saveBtn = e.target.closest('button[data-peer-save]');
            if (saveBtn) {
                handleSavePeerEval(
                    saveBtn.getAttribute('data-peer-save'),
                    saveBtn.getAttribute('data-peer-name'),
                    saveBtn.getAttribute('data-peer-role'),
                    saveBtn
                );
            }
        });

        // 관리자 탭
        document.querySelectorAll('[data-adm-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var target = btn.getAttribute('data-adm-tab');
                document.querySelectorAll('[data-adm-tab]').forEach(function (b) {
                    b.classList.toggle('active', b === btn);
                });
                document.getElementById('admGroupTab').classList.toggle('hidden', target !== 'group');
                document.getElementById('admObsTab').classList.toggle('hidden', target !== 'obs');
                document.getElementById('admSaengibuTab').classList.toggle('hidden', target !== 'saengibu');
            });
        });

        document.getElementById('btnAdminLogout').addEventListener('click', function () {
            document.getElementById('adminSection').classList.add('hidden');
            document.getElementById('authSection').classList.remove('hidden');
            switchAuthTab('login');
        });
        document.getElementById('btnAdmLoad').addEventListener('click', loadAdminClassData);
        document.getElementById('btnOpenAiLimit').addEventListener('click', openAiLimitModal);
        document.getElementById('btnSaveAiLimit').addEventListener('click', handleSaveAiLimit);
        document.getElementById('btnCloseAiLimit').addEventListener('click', function () {
            document.getElementById('aiLimitModal').style.display = 'none';
        });
        document.getElementById('aiLimitDateInput').addEventListener('change', function (e) {
            if (e.target.value) fetchAiLimitForModal(e.target.value);
        });
        ['aiMinCountInput', 'aiMaxCountInput'].forEach(function (numId) {
            var numEl = document.getElementById(numId);
            if (!numEl) return;
            numEl.addEventListener('input', function (e) {
                var digits = e.target.value.replace(/[^0-9]/g, '');
                if (e.target.value !== digits) e.target.value = digits;
            });
        });
        document.getElementById('admDate').addEventListener('change', function (e) {
            document.getElementById('obsDateInput').value = e.target.value;
            if (document.getElementById('admClass').value.trim()) {
                loadAdminClassData();
            } else if (e.target.value) {
                fetchAiLimitForModal(e.target.value, true);
            }
        });
        document.getElementById('btnOpenQuestionAssign').addEventListener('click', openQuestionAssignModal);
        document.getElementById('btnConfirmQuestionAssign').addEventListener('click', handleConfirmQuestionAssign);
        document.getElementById('btnCloseQuestionAssign').addEventListener('click', function () {
            document.getElementById('questionAssignModal').style.display = 'none';
        });

        document.getElementById('btnPickRep').addEventListener('click', openRepPickModal);
        document.querySelectorAll('[data-rep-mode]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchRepModalMode(btn.getAttribute('data-rep-mode'));
            });
        });
        document.getElementById('btnConfirmManualRep').addEventListener('click', handleConfirmManualRep);
        document.getElementById('btnConfirmAutoRep').addEventListener('click', handleConfirmAutoRep);
        document.querySelectorAll('.btn-close-rep-modal').forEach(function (btn) {
            btn.addEventListener('click', function () {
                document.getElementById('repPickModal').style.display = 'none';
            });
        });

        document.getElementById('btnRotateRoles').addEventListener('click', function () { assignGroups('rotate'); });
        document.getElementById('btnShuffleGroups').addEventListener('click', function () { assignGroups('shuffle'); });
        updateRepPickCountOptions([]);

        // 관찰 기록 학생 조회 & 다중 작성/삭제
        document.getElementById('obsStudentSelect').addEventListener('change', function (e) {
            loadStudentDetailsForTab('obs', Number(e.target.value));
        });
        document.getElementById('btnObsLoadStudent').addEventListener('click', function () {
            loadStudentDetailsForTab('obs', Number(document.getElementById('obsStudentSelect').value));
        });
        document.getElementById('btnAddObs').addEventListener('click', handleAddObservation);
        document.getElementById('obsHistoryList').addEventListener('click', function (e) {
            var delBtn = e.target.closest('button[data-del-obs-row]');
            if (!delBtn) return;
            handleDeleteObservation(Number(delBtn.getAttribute('data-del-obs-row')));
        });

        // 생기부 학생 조회 & 생성
        document.getElementById('sbStudentSelect').addEventListener('change', function (e) {
            loadStudentDetailsForTab('saengibu', Number(e.target.value));
        });
        document.getElementById('btnSbLoadStudent').addEventListener('click', function () {
            loadStudentDetailsForTab('saengibu', Number(document.getElementById('sbStudentSelect').value));
        });
        document.getElementById('btnGenSaengibu').addEventListener('click', generateSaengibu);
        document.getElementById('btnCopySaengibu').addEventListener('click', function () {
            var out = document.getElementById('sbOutput');
            out.select();
            navigator.clipboard.writeText(out.value).then(function () {
                showCustomAlert('복사 완료', '클립보드에 복사되었습니다.');
            });
        });

        // 사용법 & 커스텀 알림 모달
        var helpModal = document.getElementById('helpModal');
        var aiLimitModal = document.getElementById('aiLimitModal');
        var questionAssignModal = document.getElementById('questionAssignModal');
        var repPickModal = document.getElementById('repPickModal');
        document.getElementById('btnHelp').addEventListener('click', function () {
            helpModal.style.display = 'flex';
        });
        document.getElementById('btnHelpClose').addEventListener('click', function () {
            helpModal.style.display = 'none';
        });
        window.addEventListener('click', function (e) {
            if (e.target === helpModal) helpModal.style.display = 'none';
            if (e.target === aiLimitModal) aiLimitModal.style.display = 'none';
            if (e.target === questionAssignModal) questionAssignModal.style.display = 'none';
            if (e.target === repPickModal) repPickModal.style.display = 'none';
        });
        document.getElementById('btnCustomAlertClose').addEventListener('click', function () {
            document.getElementById('customAlertOverlay').style.display = 'none';
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initApp);
    } else {
        initApp();
    }
})();

(function () {
    'use strict';

    // =========================================================================
    // ⭐ Google Apps Script 웹 앱 배포 URL을 입력하세요 ⭐
    // =========================================================================
    var GAS_WEB_APP_URL = 'https://script.google.com/macros/s/AKfycbwqmXHeCJx2ZF4L0T29LjPi-40o5GRndnATIjs52LmVmAxzWMRVYCxTRBhdt0wMeK8G/exec';

    // =========================================================================
    // 상태 변수
    // =========================================================================
    var currentStudent = null;
    var currentGroupInfo = null;
    var classGroups = [];
    var maxAiCount = 7;
    var aiUsedCount = 0;
    var chatHistory = [];
    var savedRange = null;

    var mediaRecorder = null;
    var audioChunks = [];
    var isRecording = false;

    var adminStudents = [];
    var yearMap = {};

    // =========================================================================
    // 공통 유틸 & 금칙어 필터
    // =========================================================================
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

    function callApi(payload) {
        if (!GAS_WEB_APP_URL || GAS_WEB_APP_URL.indexOf('http') !== 0) {
            return Promise.reject(new Error('main.js에 GAS 웹 앱 URL을 먼저 입력해 주세요.'));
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
            return data;
        });
    }

    // =========================================================================
    // 학년도 / 반 목록 불러오기
    // =========================================================================
    function loadMeta() {
        if (!GAS_WEB_APP_URL || GAS_WEB_APP_URL.indexOf('http') !== 0) return;
        callApi({ action: 'getMeta' }).then(function (data) {
            yearMap = data.yearMap || {};
            var yearList = document.getElementById('yearList');
            yearList.innerHTML = (data.years || []).map(function (y) {
                return '<option value="' + y + '"></option>';
            }).join('');
            if (data.years && data.years.length > 0) {
                document.getElementById('regYear').value = data.years[0];
                document.getElementById('admYear').value = data.years[0];
                updateClassDatalist(data.years[0]);
            }
        }).catch(function () {});
    }

    function updateClassDatalist(year) {
        var list = yearMap[year] || [];
        document.getElementById('classList').innerHTML = list.map(function (c) {
            return '<option value="' + c + '"></option>';
        }).join('');
    }

    // =========================================================================
    // 인증 (로그인 / 회원가입 / 관리자)
    // =========================================================================
    function switchAuthTab(tab) {
        var topTabs = document.getElementById('authTopTabs');
        // 회원가입 페이지에서는 상단 로그인/관리자 버튼 숨김
        topTabs.classList.toggle('hidden', tab === 'register');

        document.querySelectorAll('[data-auth-tab]').forEach(function (btn) {
            btn.classList.toggle('active', btn.getAttribute('data-auth-tab') === tab);
        });
        document.getElementById('tabLogin').classList.toggle('hidden', tab !== 'login');
        document.getElementById('tabRegister').classList.toggle('hidden', tab !== 'register');
        document.getElementById('tabAdmin').classList.toggle('hidden', tab !== 'admin');
    }

    function handleRegister() {
        var btn = document.getElementById('btnRegister');
        btn.disabled = true;
        btn.textContent = '처리 중...';

        callApi({
            action: 'register',
            year: document.getElementById('regYear').value.trim(),
            className: document.getElementById('regClass').value.trim(),
            studentId: document.getElementById('regId').value.trim(),
            name: document.getElementById('regName').value.trim(),
            password: document.getElementById('regPw').value.trim()
        }).then(function (data) {
            showCustomAlert('가입 완료', data.message);
            document.getElementById('loginId').value = document.getElementById('regId').value.trim();
            document.getElementById('loginName').value = document.getElementById('regName').value.trim();
            switchAuthTab('login');
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
        }).then(function () {
            btn.disabled = false;
            btn.textContent = '가입하기';
        });
    }

    function handleLogin() {
        var btn = document.getElementById('btnLogin');
        btn.disabled = true;
        btn.textContent = '확인 중...';

        callApi({
            action: 'login',
            studentId: document.getElementById('loginId').value.trim(),
            name: document.getElementById('loginName').value.trim(),
            password: document.getElementById('loginPw').value.trim()
        }).then(function (data) {
            currentStudent = data.student;
            currentGroupInfo = data.groupInfo || { group: '', role: '질문 해결', assignedQuestion: '' };
            classGroups = data.classGroups || [];
            maxAiCount = data.maxAiCount || 7;
            aiUsedCount = Number(data.aiUsedCount || 0);

            // 시트에 저장된 기존 AI 대화 내역 복원
            chatHistory = [];
            var savedLogs = data.savedAiLogs || [];
            document.getElementById('chatBox').innerHTML = '';
            savedLogs.forEach(function (item) {
                chatHistory.push({ role: 'user', parts: [{ text: item.q }] });
                chatHistory.push({ role: 'model', parts: [{ text: item.a }] });
                appendChatMessage('user', item.q);
                appendChatMessage('ai', item.a);
            });

            enterStudentView();
        }).catch(function (err) {
            showCustomAlert('로그인 실패', err.message);
        }).then(function () {
            btn.disabled = false;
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
        }).catch(function (err) {
            showCustomAlert('접속 실패', err.message);
        });
    }

    // =========================================================================
    // 학생 화면 & 교실 자리 배치도 (조원 구성)
    // =========================================================================
    function switchStudentTab(target) {
        document.querySelectorAll('[data-st-tab]').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-st-tab') === target);
        });
        document.getElementById('stGroupsTab').classList.toggle('hidden', target !== 'groups');
        document.getElementById('stWorkTab').classList.toggle('hidden', target !== 'work');
        document.getElementById('stQuestionTab').classList.toggle('hidden', target !== 'question');
    }

    function updateStudentHeaderPills() {
        document.getElementById('stInfoPill').textContent =
            currentStudent.studentId + ' ' + currentStudent.name;
        document.getElementById('stGroupPill').textContent =
            currentGroupInfo.group ? (currentGroupInfo.group + '조') : '미배정';
        document.getElementById('stRolePill').textContent =
            '역할: ' + (currentGroupInfo.role || '질문 해결');
        document.getElementById('aiPanelTitle').textContent =
            'AI 도우미 (' + (currentGroupInfo.role || '질문 해결') + ')';
        document.getElementById('assignedQuestionBox').textContent =
            currentGroupInfo.assignedQuestion || '배정된 질문 없음';
    }

    function renderClassroomLayout() {
        var grid = document.getElementById('classroomGrid');
        if (!classGroups || classGroups.length === 0) {
            grid.innerHTML = '<div style="grid-column:1/-1; text-align:center; color:#64748b; padding:32px 0;">아직 편성된 조가 없습니다.</div>';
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
                return '<div class="seat-card ' + (isMe ? 'my-seat' : '') + '">'
                    + '<div class="seat-name">' + m.name + '</div>'
                    + '<div class="seat-id">' + m.studentId + '</div>'
                    + '<span class="seat-role">' + (m.role || '-') + '</span>'
                    + '</div>';
            }).join('');

            return '<div class="group-desk-pod ' + (isMyGroup ? 'my-group' : '') + '">'
                + '<div class="pod-header"><span>' + gKey + '조</span><span>' + members.length + '명</span></div>'
                + '<div class="pod-seats">' + seatsHtml + '</div>'
                + '</div>';
        }).join('');
    }

    function refreshClassGroups() {
        if (!currentStudent) return;
        callApi({
            action: 'getClassGroups',
            year: currentStudent.year,
            className: currentStudent.className,
            studentId: currentStudent.studentId
        }).then(function (data) {
            currentGroupInfo = data.groupInfo || currentGroupInfo;
            classGroups = data.classGroups || [];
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
            renderClassroomLayout();
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
        });
    }

    function enterStudentView() {
        document.getElementById('authSection').classList.add('hidden');
        document.getElementById('studentSection').classList.remove('hidden');
        document.getElementById('studentSideNav').classList.remove('hidden');

        updateStudentHeaderPills();
        renderClassroomLayout();
        switchStudentTab('work');

        document.getElementById('workEditor').innerHTML = '';
        savedRange = null;
        updateAiCountUI();
    }

    function updateAiCountUI() {
        var remain = Math.max(0, maxAiCount - aiUsedCount);
        document.getElementById('stAiCountPill').textContent = 'AI ' + aiUsedCount + ' / ' + maxAiCount;
        document.getElementById('aiRemainBadge').textContent = '남은 질문 ' + remain + '회';
        document.getElementById('btnAiSend').disabled = remain <= 0;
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

        // 이미지/텍스트 삽입 후 커서를 그 뒤로 이동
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
    // AI 채팅 및 문서 전송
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
            showCustomAlert('제한', '이 질문에 대한 AI 사용 횟수(7회)를 모두 사용했습니다.');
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
            role: currentGroupInfo.role,
            assignedQuestion: currentGroupInfo.assignedQuestion,
            chatHistory: chatHistory
        }).then(function (data) {
            aiUsedCount = Number(data.usedCount || (aiUsedCount + 1));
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
            group: currentGroupInfo.group,
            role: currentGroupInfo.role,
            assignedQuestion: currentGroupInfo.assignedQuestion,
            blocks: blocks,
            finalText: plainText
        }).then(function () {
            showCustomAlert('전송 완료', '작성한 최종 내용이 구글 문서에 기록되었습니다.');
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
                        group: currentGroupInfo.group,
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
        var unit = document.getElementById('qUnit').value.trim();
        var q1 = document.getElementById('qText1').value.trim();
        var q2 = document.getElementById('qText2').value.trim();

        if (hasBlockedWord(unit) || hasBlockedWord(q1) || hasBlockedWord(q2)) {
            showCustomAlert('입력 제한', '욕설, 비속어, 정치적·성적 표현은 등록할 수 없습니다.');
            return;
        }

        callApi({
            action: 'submitQuestion',
            student: currentStudent,
            unit: unit,
            questions: [q1, q2]
        }).then(function () {
            showCustomAlert('등록 완료', '질문이 저장되었습니다.');
            document.getElementById('qText1').value = '';
            document.getElementById('qText2').value = '';
        }).catch(function (err) {
            showCustomAlert('등록 실패', err.message);
        });
    }

    // =========================================================================
    // 관리자 화면
    // =========================================================================
    function loadAdminClassData() {
        var year = document.getElementById('admYear').value.trim();
        var className = document.getElementById('admClass').value.trim();
        if (!year || !className) {
            showCustomAlert('확인', '학년도와 반을 입력해 주세요.');
            return;
        }

        callApi({
            action: 'adminGetClassData',
            year: year,
            className: className
        }).then(function (data) {
            adminStudents = data.students || [];
            var pill = document.getElementById('admCountPill');
            pill.textContent = '학생 ' + adminStudents.length + '명';
            pill.classList.remove('hidden');

            renderAdminGroups(data.currentGroups || [], adminStudents);
            renderAdminObs(adminStudents);
            renderSaengibuSelect(adminStudents);
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
        });
    }

    function renderAdminGroups(groups, students) {
        var tbody = document.getElementById('admGroupBody');
        if (groups && groups.length > 0) {
            tbody.innerHTML = groups.map(function (g) {
                return '<tr>'
                    + '<td><strong>' + g.group + '조</strong></td>'
                    + '<td>' + g.studentId + '</td>'
                    + '<td>' + g.name + '</td>'
                    + '<td>' + g.role + '</td>'
                    + '<td style="text-align:left;">' + (g.assignedQuestion || '-') + '</td>'
                    + '</tr>';
            }).join('');
            return;
        }

        if (students && students.length > 0) {
            tbody.innerHTML = students.map(function (s) {
                return '<tr>'
                    + '<td style="color:#64748b;">미배정</td>'
                    + '<td>' + s.studentId + '</td>'
                    + '<td>' + s.name + '</td>'
                    + '<td style="color:#64748b;">-</td>'
                    + '<td style="text-align:left; color:#64748b;">[조원 순환]을 눌러 편성하세요</td>'
                    + '</tr>';
            }).join('');
            return;
        }

        tbody.innerHTML = '<tr><td colspan="5">등록된 학생이 없습니다.</td></tr>';
    }

    function renderAdminObs(students) {
        var tbody = document.getElementById('admObsBody');
        if (!students.length) {
            tbody.innerHTML = '<tr><td colspan="5">가입된 학생이 없습니다.</td></tr>';
            return;
        }
        tbody.innerHTML = students.map(function (s, idx) {
            return '<tr>'
                + '<td>' + s.studentId + '</td>'
                + '<td>' + s.name + '</td>'
                + '<td><select id="obsLevel_' + idx + '"><option>상</option><option selected>중</option><option>하</option></select></td>'
                + '<td><input type="text" id="obsNote_' + idx + '" placeholder="특이사항 입력" /></td>'
                + '<td><button class="btn btn-primary btn-sm" data-obs-idx="' + idx + '">저장</button></td>'
                + '</tr>';
        }).join('');
    }

    function renderSaengibuSelect(students) {
        var sel = document.getElementById('sbStudentSelect');
        sel.innerHTML = students.map(function (s, idx) {
            return '<option value="' + idx + '">' + s.studentId + ' ' + s.name + '</option>';
        }).join('');
    }

    function assignGroups(mode) {
        var year = document.getElementById('admYear').value.trim();
        var className = document.getElementById('admClass').value.trim();
        callApi({
            action: 'adminAssignGroups',
            year: year,
            className: className,
            mode: mode
        }).then(function (data) {
            renderAdminGroups(data.currentGroups || [], adminStudents);
            showCustomAlert('완료', '조 편성이 시트에 기록되었습니다.');
        }).catch(function (err) {
            showCustomAlert('오류', err.message);
        });
    }

    function createSlides() {
        var year = document.getElementById('admYear').value.trim();
        var className = document.getElementById('admClass').value.trim();
        callApi({
            action: 'adminCreateSlides',
            year: year,
            className: className
        }).then(function (data) {
            showCustomAlert('슬라이드 생성 완료', '새 창에서 슬라이드가 열립니다.');
            if (data.slideUrl) window.open(data.slideUrl, '_blank');
        }).catch(function (err) {
            showCustomAlert('생성 실패', err.message);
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

        document.getElementById('btnRegister').addEventListener('click', handleRegister);
        document.getElementById('btnLogin').addEventListener('click', handleLogin);
        document.getElementById('btnAdminLogin').addEventListener('click', handleAdminLogin);

        // 학생 왼쪽 호버 메뉴
        document.querySelectorAll('[data-st-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                switchStudentTab(btn.getAttribute('data-st-tab'));
            });
        });

        document.getElementById('btnRefreshGroups').addEventListener('click', refreshClassGroups);

        document.getElementById('btnLogout').addEventListener('click', function () {
            currentStudent = null;
            classGroups = [];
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
        document.getElementById('btnRotateRoles').addEventListener('click', function () { assignGroups('rotate'); });
        document.getElementById('btnShuffleGroups').addEventListener('click', function () { assignGroups('shuffle'); });
        document.getElementById('btnCreateSlides').addEventListener('click', createSlides);

        document.getElementById('admObsBody').addEventListener('click', function (e) {
            var btn = e.target.closest('button[data-obs-idx]');
            if (!btn) return;
            var idx = Number(btn.getAttribute('data-obs-idx'));
            var st = adminStudents[idx];
            callApi({
                action: 'adminSaveObservation',
                year: st.year,
                className: st.className,
                studentId: st.studentId,
                name: st.name,
                level: document.getElementById('obsLevel_' + idx).value,
                note: document.getElementById('obsNote_' + idx).value.trim()
            }).then(function () {
                showCustomAlert('저장 완료', st.name + ' 관찰 기록이 저장되었습니다.');
            }).catch(function (err) {
                showCustomAlert('오류', err.message);
            });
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
        document.getElementById('btnHelp').addEventListener('click', function () {
            helpModal.style.display = 'flex';
        });
        document.getElementById('btnHelpClose').addEventListener('click', function () {
            helpModal.style.display = 'none';
        });
        window.addEventListener('click', function (e) {
            if (e.target === helpModal) helpModal.style.display = 'none';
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

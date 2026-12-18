/* «Вопрос?» — игровая логика и интеграция РСЯ. */
const RSY_CONFIG = {
  enabled: true,
  debugPlaceholders: true,
  slots: {
    topBanner: { containerId: "yandex_rtb_top", blockId: "R-A-000000-1" },
    afterAnswer: { containerId: "yandex_rtb_after_answer", blockId: "R-A-000000-2" },
    bottomBanner: { containerId: "yandex_rtb_bottom", blockId: "R-A-000000-3" }
  }
};

(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const SUBJECTS = [
    ["geography","🌍 География"],["russian","📚 Русский язык"],["physics","⚛️ Физика"],
    ["history","🏛 История"],["biology","🧬 Биология"],["music","🎵 Музыка"],
    ["social","🏛 Обществознание"],["mixed","🎲 Все предметы"]
  ];
  const DIFFICULTIES = [["easy","🟢 Лёгкий"],["medium","🟡 Средний"],["hard","🔴 Тяжёлый"],["mixed","🎲 Смешанный"]];
  const ACHIEVEMENTS = [
    ["first","👣","Первый шаг",s=>s.answered>=1],
    ["ten","🔟","10 вопросов",s=>s.answered>=10],
    ["hundred","💯","Сотня вопросов",s=>s.answered>=100],
    ["perfect10","🎯","10 правильных ответов",s=>s.correct>=10],
    ["streak3","🔥","Серия 3 дня",s=>s.streak>=3],
    ["level5","🏅","Уровень 5",s=>s.level>=5]
  ];
  const STORAGE_KEY = "vopros_quiz_state_v1";
  const freshState = () => ({nickname:"Игрок",xp:0,answered:0,correct:0,streak:0,lastActive:"",wrong:[],daily:{},achievements:[]});
  let state = loadState();
  let config = {mode:"practice",subject:"geography",difficulty:"easy",count:10};
  let session = null;
  let timerInterval = null;
  let dailyTimerInterval = null;
  let adRendered = new Set();
  let lastQuestions = [];
  let toastQueue = [];

  function loadState(){
    try { return {...freshState(),...JSON.parse(localStorage.getItem(STORAGE_KEY)||"{}")}; }
    catch { return freshState(); }
  }
  function saveState(){ try { localStorage.setItem(STORAGE_KEY,JSON.stringify(state)); } catch(e){ console.warn("Не удалось сохранить прогресс",e); } }
  function level(){ return Math.floor(state.xp/100)+1; }
  function xpInLevel(){ return state.xp%100; }
  function todayKey(){ const d=new Date(); return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}`; }
  function dateString(){ return `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,"0")}-${String(new Date().getDate()).padStart(2,"0")}`; }
  function escapeText(s){ return String(s??""); }
  function showScreen(id){ document.querySelectorAll(".screen").forEach(s=>s.classList.toggle("active",s.id===id)); window.scrollTo({top:0,behavior:"smooth"}); }
  function toast(message){ const el=document.createElement("div");el.className="toast";el.textContent=message;$("toastRegion").append(el);setTimeout(()=>el.remove(),3600); }
  function updateHeader(){
    $("levelPill").textContent=`Уровень ${level()}`;$("xpHeader").textContent=`${state.xp} XP`;$("streakHeader").textContent=state.streak;
    $("mistakeCount").textContent=state.wrong.length;
  }
  function touchActivity(){
    const today=dateString();
    if(state.lastActive!==today){
      const yesterday=new Date();yesterday.setDate(yesterday.getDate()-1);
      const y=`${yesterday.getFullYear()}-${String(yesterday.getMonth()+1).padStart(2,"0")}-${String(yesterday.getDate()).padStart(2,"0")}`;
      state.streak=state.lastActive===y?state.streak+1:1;state.lastActive=today;
    }
  }
  function checkAchievements(){
    const unlocked=[];
    const stats={answered:state.answered,correct:state.correct,streak:state.streak,level:level()};
    ACHIEVEMENTS.forEach(([id,icon,name,condition])=>{
      if(condition(stats)&&!state.achievements.includes(id)){state.achievements.push(id);unlocked.push(`${icon} Новое достижение: ${name}`);}
    });
    unlocked.forEach(toast);
  }
  function award(correct){
    touchActivity();state.xp+=correct?10:2;state.answered++;if(correct)state.correct++;
    saveState();checkAchievements();updateHeader();
  }
  function getBank(){
    const source=window.QUESTIONS_BY_DIFFICULTY||{};
    const levels=config.difficulty==="mixed"?["easy","medium","hard"]:[config.difficulty];
    const subjects=config.subject==="mixed"?SUBJECTS.filter(x=>x[0]!=="mixed").map(x=>x[0]):[config.subject];
    const list=[];
    levels.forEach(l=>subjects.forEach(s=>(source[l]?.[s]||[]).forEach((q,i)=>list.push({...q,_key:`${l}:${s}:${i}`,_subject:s,_difficulty:l}))));
    return list;
  }
  function shuffle(arr){const a=[...arr];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
  function shuffleQuestion(raw){
    const original=raw.o.map((text,index)=>({text,index}));
    const opts=shuffle(original);
    return {...raw,o:opts.map(x=>x.text),a:opts.findIndex(x=>x.index===raw.a)};
  }
  function subjectLabel(key){return SUBJECTS.find(x=>x[0]===key)?.[1]||"Вопросы";}
  function difficultyLabel(key){return DIFFICULTIES.find(x=>x[0]===key)?.[1]||"Смешанный";}
  function renderYandexAd(slotKey){
    const slot=RSY_CONFIG.slots[slotKey];if(!RSY_CONFIG.enabled||!slot)return;
    const container=$(slot.containerId);if(!container)return;
    const placeholder=container.querySelector(".ad-placeholder");
    const hasRealId=slot.blockId&&!slot.blockId.includes("000000");
    if(!hasRealId){
      if(RSY_CONFIG.debugPlaceholders){container.hidden=false;if(placeholder)placeholder.hidden=false;}
      else container.hidden=true;
      return;
    }
    if(adRendered.has(slotKey))return;
    adRendered.add(slotKey);container.hidden=false;container.replaceChildren();
    window.yaContextCb=window.yaContextCb||[];
    window.yaContextCb.push(()=>{
      if(!window.Ya?.Context?.AdvManager){adRendered.delete(slotKey);container.hidden=true;return;}
      try{
        window.Ya.Context.AdvManager.render({blockId:slot.blockId,renderTo:slot.containerId});
      }catch(err){console.warn("Ошибка показа блока РСЯ",err);adRendered.delete(slotKey);container.hidden=true;}
    });
  }
  function initAds(){
    Object.keys(RSY_CONFIG.slots).forEach(key=>{
      const slot=RSY_CONFIG.slots[key],el=$(slot.containerId);if(!el)return;
      el.style.minHeight=key==="afterAnswer"?"90px":"100px";
      if(key==="afterAnswer"){el.hidden=true;}
      if(RSY_CONFIG.debugPlaceholders&&slot.blockId.includes("000000")&&key!=="afterAnswer")el.hidden=false;
      else if(!RSY_CONFIG.enabled)el.hidden=true;
    });
    renderYandexAd("topBanner");renderYandexAd("bottomBanner");
  }
  function setupMode(mode){
    config={mode,subject:"geography",difficulty:"easy",count:10};
    if(mode==="daily"){startDaily();return;}
    if(mode==="mistakes"){startMistakes();return;}
    $("setupEyebrow").textContent=({practice:"БЕСКОНЕЧНАЯ ПРАКТИКА",test:"ПРОВЕРЬ СВОИ ЗНАНИЯ",timed:"60 СЕКУНД НА РЕЗУЛЬТАТ"})[mode]||"НАСТРОЙ ИГРУ";
    $("setupTitle").textContent="Выбери предмет";
    $("setupDescription").textContent=mode==="timed"?"Испытание: 10 смешанных вопросов за 60 секунд.":"С чего начнём?";
    $("countBlock").classList.toggle("hidden",mode!=="test");
    buildChoices();showScreen("setupScreen");
  }
  function buildChoices(){
    const subjectWrap=$("subjectChoices");subjectWrap.replaceChildren();
    SUBJECTS.forEach(([key,label])=>{const b=document.createElement("button");b.className="choice-card"+(config.subject===key?" selected":"");b.textContent=label;b.addEventListener("click",()=>{config.subject=key;buildChoices();});subjectWrap.append(b);});
    const diffWrap=$("difficultyChoices");diffWrap.replaceChildren();
    DIFFICULTIES.forEach(([key,label])=>{const b=document.createElement("button");b.className="choice-card"+(config.difficulty===key?" selected":"");b.textContent=label;b.addEventListener("click",()=>{config.difficulty=key;buildChoices();});diffWrap.append(b);});
    const countWrap=$("countChoices");countWrap.replaceChildren();
    [10,20,30].forEach(n=>{const b=document.createElement("button");b.className="choice-card"+(config.count===n?" selected":"");b.textContent=`${n} вопросов`;b.addEventListener("click",()=>{config.count=n;buildChoices();});countWrap.append(b);});
  }
  function startSession(mode=config.mode,questions=null){
    clearInterval(timerInterval);
    const pool=questions||shuffle(getBank());
    if(!pool.length){toast("В этой категории пока нет вопросов.");return;}
    session={mode,queue:pool,position:0,correct:0,wrong:0,xp:0,answered:false,seen:new Set()};
    if(mode==="test"||mode==="timed"||mode==="daily"||mode==="mistakes")session.queue=session.queue.slice(0,mode==="test"?config.count:mode==="timed"?10:mode==="daily"?1:pool.length);
    lastQuestions=session.queue;
    showScreen("gameScreen");
    $("timer").classList.toggle("hidden",mode!=="timed");
    $("gameMeta").textContent=mode==="timed"?"Испытание на время":mode==="daily"?"Вопрос дня":mode==="mistakes"?"Работа над ошибками":mode==="practice"?"Практика":"Тест";
    showQuestion();
    if(mode==="timed"){session.deadline=Date.now()+60000;updateTimer();timerInterval=setInterval(updateTimer,200);}
  }
  function startDaily(){
    const key=todayKey();
    if(state.daily[key]){showDailyDone();return;}
    const all=[];
    ["easy","medium","hard"].forEach(levelKey=>SUBJECTS.filter(x=>x[0]!=="mixed").forEach(([s])=>(window.QUESTIONS_BY_DIFFICULTY?.[levelKey]?.[s]||[]).forEach((q,i)=>all.push({...q,_key:`${levelKey}:${s}:${i}`,_subject:s,_difficulty:levelKey}))));
    if(!all.length){toast("Банк вопросов пуст.");return;}
    const index=Number(key)%all.length;
    config.mode="daily";startSession("daily",[all[index]]);
  }
  function showDailyDone(){
    clearInterval(dailyTimerInterval);
    $("resultSymbol").textContent="☀️";$("resultTitle").textContent="Вопрос дня пройден!";
    const updateDailyCountdown=()=>{
      const now=new Date(),next=new Date(now);next.setHours(24,0,0,0);
      let seconds=Math.max(0,Math.floor((next-now)/1000));
      const h=String(Math.floor(seconds/3600)).padStart(2,"0");seconds%=3600;
      const m=String(Math.floor(seconds/60)).padStart(2,"0"),sec=String(seconds%60).padStart(2,"0");
      $("resultSubtitle").textContent=`Новый вопрос через ${h}:${m}:${sec}`;
    };
    updateDailyCountdown();dailyTimerInterval=setInterval(updateDailyCountdown,1000);
    $("resultCorrect").textContent=state.daily[todayKey()].correct?1:0;
    $("resultTotal").textContent="1";
    $("resultPercent").textContent=state.daily[todayKey()].correct?"100%":"0%";
    $("resultXp").textContent="+0";
    $("resultWrong").textContent=state.daily[todayKey()].correct?0:1;
    showScreen("resultScreen");
  }
  function startMistakes(){
    if(!state.wrong.length){toast("Ошибок пока нет. Отличная работа!");return;}
    config.mode="mistakes";
    const questions=state.wrong.map(item=>({...item.question,_wrongId:item.id,_subject:item.subject,_difficulty:item.difficulty||"mixed"}));
    startSession("mistakes",shuffle(questions));
  }
  function updateTimer(){
    if(!session||session.mode!=="timed")return;
    const left=Math.max(0,Math.ceil((session.deadline-Date.now())/1000));
    $("timer").textContent=`00:${String(left).padStart(2,"0")}`;
    if(left<=0){clearInterval(timerInterval);finishSession(true);}
  }
  function showQuestion(){
    if(!session)return;
    if(session.position>=session.queue.length){finishSession(false);return;}
    const raw=session.queue[session.position];const q=shuffleQuestion(raw);session.current=q;session.answered=false;
    $("questionText").textContent=escapeText(q.q);$("subjectTag").textContent=subjectLabel(q._subject);$("difficultyTag").textContent=difficultyLabel(q._difficulty);
    const finite=["test","timed","daily","mistakes"].includes(session.mode);
    $("questionCounter").textContent=finite?`${session.position+1} / ${session.queue.length}`:`Вопрос ${session.position+1}`;
    $("questionProgress").style.width=finite?`${(session.position/session.queue.length)*100}%`:"100%";
    $("explanation").classList.add("hidden");$("gameActions").classList.add("hidden");
    const list=$("answerList");list.replaceChildren();
    q.o.forEach((option,index)=>{
      const b=document.createElement("button");b.className="answer-btn";
      const letter=document.createElement("span");letter.className="answer-letter";letter.textContent="АБВГ"[index];
      const text=document.createElement("span");text.textContent=escapeText(option);
      b.append(letter,text);b.addEventListener("click",()=>answer(index));list.append(b);
    });
    if(session.mode==="daily")$("gameMeta").textContent="Один вопрос · один шанс";
    renderYandexAd("topBanner");
  }
  function answer(index){
    if(!session||session.answered)return;
    const q=session.current,correct=index===q.a;session.answered=true;
    const buttons=[...$("answerList").querySelectorAll("button")];
    buttons.forEach((b,i)=>{b.disabled=true;if(i===q.a)b.classList.add("correct");else if(i===index)b.classList.add("wrong");});
    session.correct+=correct?1:0;session.wrong+=correct?0:1;
    const gained=correct?10:2;session.xp+=gained;award(correct);
    if(!correct){
      const record={id:`${Date.now()}_${Math.random().toString(36).slice(2)}`,subject:q._subject,difficulty:q._difficulty,question:{q:q.q,o:q.o,a:q.a,e:q.e||""}};
      if(!state.wrong.some(x=>x.question.q===record.question.q&&x.subject===record.subject))state.wrong.push(record);
    }else if(session.mode==="mistakes"&&q._wrongId){state.wrong=state.wrong.filter(x=>x.id!==q._wrongId);}
    if(session.mode==="daily")state.daily[todayKey()]={answered:true,correct};
    saveState();updateHeader();
    $("answerStatus").textContent=correct?"✓ Правильно!":`✕ Неверно. Правильный ответ: ${"АБВГ"[q.a]}. ${q.o[q.a]}`;
    $("answerStatus").style.color=correct?"var(--green)":"var(--red)";
    $("explanationText").textContent=escapeText(q.e||"Пояснение к этому вопросу пока не добавлено.");
    $("explanation").classList.remove("hidden");$("gameActions").classList.remove("hidden");
    $("nextQuestion").textContent=session.mode==="daily"?"Посмотреть результат →":session.position===session.queue.length-1&&session.mode!=="practice"?"Завершить →":"Следующий вопрос →";
    renderYandexAd("afterAnswer");
  }
  function nextQuestion(){
    if(!session||!session.answered)return;
    if(session.mode==="daily"){finishSession(false);return;}
    session.position++;
    if(session.mode==="practice"&&session.position>=session.queue.length){
      const used=new Set(session.queue.map(q=>q._key));const next=shuffle(getBank().filter(q=>!used.has(q._key)));
      session.queue=next.length?next:shuffle(getBank());session.position=0;
    }
    showQuestion();
  }
  function finishSession(timeout){
    if(!session)return;clearInterval(timerInterval);clearInterval(dailyTimerInterval);
    const finished=session;session=null;
    const total=finished.mode==="practice"?finished.position+(finished.answered?1:0):finished.mode==="timed"?finished.position+(finished.answered?1:0):finished.queue.length;
    const correct=finished.correct,wrong=finished.wrong,percent=total?Math.round(correct/total*100):0;
    if(finished.mode==="daily"&&!state.daily[todayKey()])state.daily[todayKey()]={answered:true,correct:correct>0};
    $("resultSymbol").textContent=timeout?"⏱":percent>=80?"🏆":percent>=50?"⭐":"💪";
    $("resultTitle").textContent=timeout?"Время вышло!":percent>=90?"Превосходно!":percent>=70?"Очень хорошо!":percent>=50?"Неплохой результат!":"Не сдавайся!";
    $("resultSubtitle").textContent=timeout?"Испытание завершено по таймеру.":"Вот как ты справился с заданием.";
    $("resultCorrect").textContent=correct;$("resultTotal").textContent=total;$("resultPercent").textContent=`${percent}%`;$("resultXp").textContent=`+${finished.xp}`;$("resultWrong").textContent=wrong;
    $("playAgain").textContent=finished.mode==="daily"?"На главную":"Сыграть ещё";
    $("playAgain").onclick=()=>finished.mode==="daily"?showScreen("homeScreen"):setupMode(finished.mode);
    showScreen("resultScreen");updateHeader();
  }
  function openProfile(){
    $("nicknameInput").value=state.nickname;$("profileLevel").textContent=level();$("profileXp").textContent=state.xp;$("profileStreak").textContent=state.streak;
    $("profileAnswered").textContent=state.answered;$("profileCorrect").textContent=state.correct;
    $("profileAccuracy").textContent=state.answered?`${Math.round(state.correct/state.answered*100)}%`:"0%";
    $("profileProgress").style.width=`${xpInLevel()}%`;$("profileProgressText").textContent=`${xpInLevel()} / 100 XP до следующего уровня`;
    const list=$("achievementList");list.replaceChildren();
    ACHIEVEMENTS.forEach(([id,icon,name])=>{const el=document.createElement("div");el.className="achievement"+(state.achievements.includes(id)?"":" locked");const i=document.createElement("span");i.textContent=icon;const t=document.createElement("span");t.textContent=name;el.append(i,t);list.append(el);});
    $("profileModal").classList.remove("hidden");
  }
  function closeModal(id){$(id)?.classList.add("hidden");}
  function saveNickname(){
    const value=$("nicknameInput").value.trim().slice(0,20);
    if(!value){toast("Введи никнейм.");return;}
    state.nickname=value;saveState();toast("Никнейм сохранён.");closeModal("profileModal");
  }
  function applyTheme(theme){document.documentElement.dataset.theme=theme;localStorage.setItem("vopros_theme",theme);$("themeToggle").textContent=theme==="dark"?"☀":"☾";}
  function init(){
    $("year").textContent=new Date().getFullYear();updateHeader();
    try{applyTheme(localStorage.getItem("vopros_theme")||"light");}catch{applyTheme("light");}
    document.querySelectorAll("[data-mode]").forEach(b=>b.addEventListener("click",()=>setupMode(b.dataset.mode)));
    $("homeBrand").addEventListener("click",e=>{e.preventDefault();showScreen("homeScreen");});
    $("setupBack").addEventListener("click",()=>showScreen("homeScreen"));
    $("startGame").addEventListener("click",()=>{
      if(config.mode==="timed"){config.subject="mixed";config.difficulty="mixed";}
      const pool=shuffle(getBank());if(!pool.length){toast("Для этого выбора пока нет вопросов.");return;}
      startSession(config.mode,pool);
    });
    $("quitGame").addEventListener("click",()=>{if(session)finishSession(false);else showScreen("homeScreen");});
    $("nextQuestion").addEventListener("click",nextQuestion);
    $("resultHome").addEventListener("click",()=>showScreen("homeScreen"));
    $("profileOpen").addEventListener("click",openProfile);$("saveNickname").addEventListener("click",saveNickname);
    document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>closeModal(b.dataset.close)));
    $("profileModal").addEventListener("click",e=>{if(e.target.id==="profileModal")closeModal("profileModal");});
    $("themeToggle").addEventListener("click",()=>applyTheme(document.documentElement.dataset.theme==="dark"?"light":"dark"));
    document.addEventListener("keydown",e=>{
      if(!$("gameScreen").classList.contains("active")||!session||$("profileModal").classList.contains("active"))return;
      if(["1","2","3","4"].includes(e.key)&&!session.answered){answer(Number(e.key)-1);}
      else if((e.key==="Enter"||e.key===" ")&&session.answered){e.preventDefault();nextQuestion();}
    });
    initAds();
  }
  document.addEventListener("DOMContentLoaded",init);
})();
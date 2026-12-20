"use strict";
// A small pilot: official visit guidance, followed by a question for the original Shorts comments.
const VISIT_NOTES=Object.freeze({
  kzhI95cI6Y8:{
    tip:'마을 주민이 실제로 생활하는 골목이에요. 조용히 둘러보고, 주민의 사생활이 찍히지 않도록 사진은 공개된 전망대나 포토존에서 찍어 보세요.',
    prompt:'전망대에서 내려다본 풍경과 골목에서 만난 작품 중, 무엇이 더 기억에 남았나요?',
    source:'사하구 공식 관광지도',
    url:'https://www.saha.go.kr/tour/Downfiles/2026_saha_tour_map01_kor.pdf'
  },
  ge3mCCl4L3g:{
    tip:'연못에 비친 전각을 보고 싶다면 해가 진 뒤에 둘러보세요. 일몰 후 전각과 연못 주변에 경관 조명이 켜져요.',
    prompt:'연못에 비친 전각은 어느 쪽에서 봤을 때 가장 인상적이었나요?',
    source:'경주시 공식 관광안내',
    url:'https://gyeongju.go.kr/tour/page.do?mnu_uid=4859'
  },
  GfJKJPvdJiI:{
    tip:'정상까지 오르지 않아도 우뭇개해안 쪽 무료 탐방로에서 성산일출봉과 바다를 함께 볼 수 있어요.',
    prompt:'정상에 오르지 않고 둘러봤다면, 어디에서 본 바다 풍경이 가장 기억에 남나요?',
    source:'제주 공식 관광안내 · 비짓제주',
    url:'https://www.visitjeju.net/kr/detail/view?contentsid=cont_000000000500349'
  }
});
// Only owner-authored posts that cover the photographed landmark, not generic city guides.
const TRAVEL_ARTICLES=Object.freeze({
  q0I9xRfgG1Y:{label:'유니콘 건담이 나온 오다이바 여행기',url:'https://m.blog.naver.com/penta309/224475440841'},
  'Mjt5hZKEs-M':{label:'트리뷴 타워가 보이는 시카고 여행기',url:'https://m.blog.naver.com/penta309/224468144587'},
  'Jxg_p-kjjAo':{label:'상하이 주가각 수향마을 여행기',url:'https://m.blog.naver.com/penta309/224479274033'}
});
const DECKS=[{"key":"first","name":"1탄 · 국내외 명소","start":0,"end":5},{"key":"second","name":"2탄 · 항구에서 경기장까지","start":5,"end":10},{"key":"third","name":"3탄 · 오래된 건축","start":10,"end":15},{"key":"fourth","name":"4탄 · 궁과 성문","start":15,"end":19},{"key":"fifth","name":"5탄 · 돌로 쌓은 명소","start":19,"end":23},{"key":"all","name":"23문제 한 번에","start":0,"end":23}];
const $=id=>document.getElementById(id);
let deck=null,run=[],index=0,points=0,answered=false,hints=0,streak=0,bestStreak=0,statuses=[];
const SAVE_PREFIX='notopened.places.v1.';
const BEST_KEY='notopened.places.best.v1';
const DECK_ORDER=['first','second','third','fourth','fifth'];
function loadBests(){
  try{const raw=JSON.parse(localStorage.getItem(BEST_KEY));return raw&&typeof raw==='object'?raw:{};}catch{return{};}
}
function saveBest(key,right,total){
  if(!key)return loadBests();
  const all=loadBests(),prev=all[key];
  if(!prev||right>Number(prev.best)||!prev.done){
    all[key]={best:Math.max(right,Number(prev&&prev.best)||0),total,done:true,at:new Date().toISOString().slice(0,10)};
    try{localStorage.setItem(BEST_KEY,JSON.stringify(all));}catch{}
  }
  return all;
}
const itemById=new Map(ITEMS.map(q=>[q.id,q]));
const questionsFor=d=>d.ids?d.ids.map(id=>itemById.get(id)):ITEMS.slice(d.start,d.end);
const params=new URLSearchParams(location.search);
const selected=params.get('set');
const challenge=itemById.get(params.get('q'));
function registerPlaceDeck({key,name,ids}){
  if(!/^region-[a-z-]{1,25}$/.test(key)||typeof name!=='string'||!Array.isArray(ids)||!ids.length
     ||new Set(ids).size!==ids.length||ids.some(id=>!itemById.has(id))||DECKS.some(d=>d.key===key))return false;
  DECKS.push({key,name,ids:[...ids]});
  if(!challenge&&selected===key)launch(key,true);
  else if(!$('choose').hidden)renderResumes();
  return true;
}
const signature=questions=>questions.map(q=>q.id).join(',');
function loadGame(d){
  try{
    const state=JSON.parse(localStorage.getItem(SAVE_PREFIX+d.key));
    const questions=questionsFor(d);
    if(!state||state.signature!==signature(questions)||!Number.isInteger(state.index)||state.index<0||state.index>=questions.length
       ||!Number.isInteger(state.points)||state.points<0||!Number.isFinite(state.savedAt))return null;
    if(state.choice!==null&&!questions[state.index].choices.includes(state.choice))return null;
    const currentPoint=state.choice===questions[state.index].answer?1:0;
    if(state.points<currentPoint||state.points>state.index+currentPoint)return null;
    return state;
  }catch{return null;}
}
function saveGame(choice){
  if(deck.single)return;
  try{localStorage.setItem(SAVE_PREFIX+deck.key,JSON.stringify({signature:signature(run),index,points,choice,savedAt:Date.now()}));}catch{}
}
function clearGame(key){
  try{localStorage.removeItem(SAVE_PREFIX+key);}catch{}
}
let latest=null;
function renderResumes(){
  latest=null;
  const bests=loadBests();
  DECKS.forEach(d=>{
    const state=loadGame(d), size=questionsFor(d).length;
    const btn=document.querySelector('[data-key="'+d.key+'"]');
    const small=btn&&btn.querySelector('small');
    if(small)small.textContent=state?`이어 풀기 · ${state.index+1}/${size}번 문제`:size+'문제'+(d.key==='all'?' · 전체 도전':'');
    if(state&&(!latest||state.savedAt>latest.state.savedAt))latest={deck:d,state};
    const rec=bests[d.key];
    if(btn){
      btn.classList.toggle('done',!!(rec&&rec.done));
      let badge=btn.querySelector('.deck-best');
      if(rec){
        if(!badge){badge=document.createElement('span');badge.className='deck-best';btn.append(badge);}
        badge.textContent='최고 '+rec.best+'/'+rec.total+(rec.done?' ✓':'');
        badge.title='이 브라우저에 저장된 최고 기록';
      }else if(badge)badge.remove();
    }
  });
  $('resume-card').hidden=!latest;
  if(latest){
    const {deck:d,state}=latest;
    put('resume-info',`${d.name} · ${state.index+1}번 문제 / ${questionsFor(d).length}문제`);
  }
  const line=$('records-line');
  if(line){
    const done=DECK_ORDER.filter(k=>bests[k]&&bests[k].done).length;
    const best=DECK_ORDER.reduce((m,k)=>Math.max(m,bests[k]?Number(bests[k].best)||0:0),0);
    line.textContent=done?`끝까지 푼 묶음 ${done}/5 · 가장 높은 기록 ${best}문제 · 기록은 이 브라우저에만 저장돼요.`:'묶음을 끝까지 풀면 최고 점수가 여기에 저장돼요.';
  }
}
const view=(id)=>['choose','game','result'].forEach(x=>$(x).hidden=x!==id);
const put=(id,text)=>{$(id).textContent=text;};
function addLink(el,label,url){const a=document.createElement('a');a.textContent=label;a.href=url;a.target='_blank';a.rel='noopener noreferrer';el.append(a);}
function showQuestion(savedChoice=null){
  document.dispatchEvent(new Event('notopened:place-question'));
  const q=run[index];
  answered=false;view('game');$('feedback').hidden=true;$('visit-note').hidden=true;$('travel-article').hidden=true;$('travel-article-link').removeAttribute('href');
  const reg=$('answer-region');if(reg){reg.hidden=true;reg.textContent='';}
  resetShare('question-shared','question-share-url');
  $('hint').disabled=false;put('hint-status','');$('hint-status').classList.remove('is-structured');
  put('back',deck.single?'다른 문제 고르기':'다른 묶음 고르기');
  put('set-name',deck.name);put('count',`${index+1} / ${run.length}`);
  $('progress').max=run.length;$('progress').value=index;
  put('prompt',q.prompt);$('photo').alt='정답을 가린 장소 사진. 사진을 보기 어렵다면 아래 질문의 글 단서를 참고하세요.';$('photo').src='./frames/'+q.id+'.webp';
  $('choices').replaceChildren();
  q.choices.forEach((choice,i)=>{const b=document.createElement('button');b.type='button';b.textContent=String.fromCharCode(65+i)+'. '+choice;b.addEventListener('click',()=>answer(choice,b));$('choices').append(b);});
  renderStreak();updateSide();
  const previous=q.choices.indexOf(savedChoice);
  if(previous>=0)answer(savedChoice,$('choices').children[previous],true);
  else $('prompt').focus();
}
function answer(choice,b,restoring=false){
  if(answered)return;
  answered=true; const q=run[index],ok=q.answer===choice;
  if(!restoring){
    if(ok){points++;window.notopenedPlaceStamps?.record(q.id);}
    saveGame(choice);
  }
  if(ok&&!restoring){streak++;bestStreak=Math.max(bestStreak,streak);}
  else if(!ok&&!restoring){streak=0;}
  statuses[index]=ok?'ok':'no';
  $('hint').disabled=true;
  [...$('choices').children].forEach((el,i)=>{el.disabled=true;if(q.choices[i]===q.answer)el.classList.add('correct');});if(!ok)b.classList.add('incorrect');
  put('verdict',(ok?'정답! ':'정답은 ')+q.answer);
  const reg=$('answer-region');
  if(reg){reg.hidden=!q.region;reg.textContent=q.region?'📍 '+q.region:'';}
  put('clue',q.clue);$('short').href='https://www.youtube.com/shorts/'+q.id;
  /* 2026-12-16 새벽 5차: 정답 해설 아래에 명소의 역사·지리 배경 한 단락 */
  const storyBox=$('story-box');
  if(storyBox){if(q.story){$('story').textContent=q.story;storyBox.hidden=false;}else{$('story').textContent='';storyBox.hidden=true;}}
  const cr=$('credit');cr.replaceChildren(document.createTextNode('사진: '+q.author));
  if(q.license){
    cr.append(' / Wikimedia Commons · ');
    const license=q.license==='CC0'?'https://creativecommons.org/publicdomain/zero/1.0/':'https://creativecommons.org/licenses/'+q.license.replace('CC ','').toLowerCase().replace(' ','/')+'/';
    addLink(cr,q.license,license);cr.append(' · 쇼츠 화면에서 자름·크기 조정');
    if(q.file){cr.append(' · ');addLink(cr,'원본 사진','https://commons.wikimedia.org/wiki/File:'+encodeURIComponent(q.file.replaceAll(' ','_')));}
  }
  const article=TRAVEL_ARTICLES[q.id];
  if(article){
    put('travel-article-link',article.label+' ↗');
    $('travel-article-link').href=article.url;$('travel-article').hidden=false;
  }
  const visit=VISIT_NOTES[q.id], visitNote=$('visit-note');
  if(visit){
    put('visit-tip',visit.tip);put('visit-prompt',visit.prompt);
    put('visit-source',visit.source);$('visit-source').href=visit.url;
    visitNote.hidden=false;
  }
  $('progress').value=index+1;put('next',index+1===run.length?'점수 보기':'다음 문제');
  $('feedback').hidden=false;renderStreak();updateSide();
  $('verdict').setAttribute('tabindex','-1');$('verdict').focus();
}
function gradeLine(rate){
  const hintNote=hints?' · 힌트 '+hints+'번 사용':'';
  if(rate===100)return '🏆 만점! 사진만 보고 명소를 다 찾았어요.';
  if(rate>=80)return '🥇 거의 다 맞혔어요 — 여행 고수!'+hintNote;
  if(rate>=60)return '🥈 절반을 넘었어요 — 동네 안내인!'+hintNote;
  if(rate>=40)return '🥉 첫걸음이에요. 사진 속 간판과 건물 모양부터 눈여겨보세요.';
  return '🧭 다시 도전해 볼까요? 사진의 하늘·지붕·바닥 재질이 단서예요.';
}
function renderStreak(){
  const b=$('streak-badge');if(!b)return;
  b.hidden=streak<2;
  b.textContent='🔥 연속 '+streak+' 정답';
  b.classList.toggle('hot',streak>=4);
}
function renderSideQueue(){
  const q=$('side-queue');if(!q)return;
  q.replaceChildren();
  if(!run.length){
    const li=document.createElement('li');li.className='side-empty';li.textContent='아직 시작하지 않았어요.';q.append(li);return;
  }
  run.forEach(item=>{
    const li=document.createElement('li'),span=document.createElement('span');
    span.textContent=item.prompt;li.append(span);q.append(li);
  });
}
function updateStamps(){
  const el=$('side-stamps');if(!el)return;
  const total=ITEMS.length;
  const n=window.notopenedPlaceStamps&&Array.isArray(window.notopenedPlaceStamps.list())?window.notopenedPlaceStamps.list().length:0;
  el.textContent=n+' / '+total;
  const m=$('side-stamp-meter');if(m)m.style.width=(total?n/total*100:0)+'%';
}
document.addEventListener('notopened:stamp-change',updateStamps);
function updateSide(){
  if(!$('side-deck'))return;
  put('side-deck',deck?deck.name:'묶음을 고르면 시작해요');
  put('side-progress',`${run.length?Math.min(index+1,run.length):0} / ${run.length}`);
  $('side-meter').style.width=(run.length?((index+(answered?1:0))/run.length*100):0)+'%';
  put('side-score',String(points));put('side-streak',String(streak));put('side-max',String(bestStreak));
  const items=[...$('side-queue').children];
  items.forEach((li,i)=>{
    li.classList.toggle('now',i===index&&!$('game').hidden);
    li.classList.toggle('ok',statuses[i]==='ok');
    li.classList.toggle('no',statuses[i]==='no');
  });
}
function launch(key,resume=false){
  const d=DECKS.find(x=>x.key===key);if(!d)return;
  deck=d;run=questionsFor(d);
  const state=resume?loadGame(d):null;
  index=state?state.index:0;points=state?state.points:0;
  hints=0;streak=0;bestStreak=0;statuses=run.map(()=>null);
  renderSideQueue();
  showQuestion(state?state.choice:null);
}
function launchChallenge(q){
  deck={name:'친구가 보낸 문제',single:true};
  run=[q];index=0;points=0;hints=0;streak=0;bestStreak=0;statuses=[null];
  renderSideQueue();
  showQuestion();
}
/* 2026-12-21 새벽 1차: 오늘의 랜덤 1문제 — 직전에 뽑은 문제는 피해서 23곳 중 하나를 바로 출제. 저장 키·URL 파라미터 없음. */
let lastRandomId=null;
function launchRandom(){
  const pool=ITEMS.filter(q=>q.id!==lastRandomId);
  const list=pool.length?pool:ITEMS;
  const q=list[Math.floor(Math.random()*list.length)];
  lastRandomId=q.id;
  deck={name:'🎲 오늘의 랜덤 1문제',single:true,random:true};
  run=[q];index=0;points=0;hints=0;streak=0;bestStreak=0;statuses=[null];
  renderSideQueue();
  showQuestion();
}
function showMenu(){
  // 묶음 고르기로 돌아오면 직전 라운드 상태를 비워 사이드 패널이 남은 진행을 보여주지 않게 한다.
  deck=null;run=[];index=0;points=0;answered=false;hints=0;streak=0;bestStreak=0;statuses=[];
  renderSideQueue();
  renderResumes();view('choose');updateSide();
  (latest?$('resume'):document.querySelector('[data-key]')).focus();
}
document.querySelectorAll('[data-key]').forEach(b=>b.addEventListener('click',()=>launch(b.dataset.key,true)));
const randomQuestionBtn=$('randomQuestion');if(randomQuestionBtn)randomQuestionBtn.addEventListener('click',launchRandom);
$('resume').addEventListener('click',()=>{if(latest)launch(latest.deck.key,true);});
$('restart').addEventListener('click',()=>{if(latest){const key=latest.deck.key;clearGame(key);launch(key);}});
$('back').addEventListener('click',showMenu);$('more').addEventListener('click',showMenu);
$('hint').addEventListener('click',()=>{
  if(answered||!run.length)return;
  const q=run[index];
  const wrong=[...$('choices').children].filter((el,i)=>q.choices[i]!==q.answer&&!el.classList.contains('eliminated'));
  if(wrong.length<=1)return;
  const pick=wrong[Math.floor(Math.random()*wrong.length)];
  pick.classList.add('eliminated');pick.disabled=true;hints++;
  /* 2026-12-13 새벽 2차: 힌트 결과를 지역 칩 + 한 줄로 나눠 읽기 쉽게. 지운 선택지에도 표시를 남긴다. */
  pick.dataset.hint='1';
  const left=[...$('choices').children].filter(el=>!el.classList.contains('eliminated')).length;
  const status=$('hint-status');
  status.replaceChildren();
  if(q.region){const chip=document.createElement('span');chip.className='hint-region';chip.textContent='📍 '+q.region;status.append(chip);}
  const line=document.createElement('span');line.className='hint-line';
  line.textContent='오답 하나를 지웠어요 — 남은 선택지 '+left+'개'+(left>2?' · 한 번 더 쓸 수 있어요':'');
  status.append(line);
  status.classList.add('is-structured');
  if(wrong.length===2){$('hint').disabled=true;}
});
document.addEventListener('keydown',e=>{
  if($('game').hidden||e.altKey||e.ctrlKey||e.metaKey)return;
  const tag=(e.target.tagName||'').toLowerCase();
  if(tag==='input'||tag==='textarea'||tag==='select')return;
  if(!answered&&(e.key==='h'||e.key==='H')){e.preventDefault();if(!$('hint').disabled)$('hint').click();return;}
  if(!answered&&/^[1-4a-d]$/i.test(e.key)){
    const i='1234'.includes(e.key)?Number(e.key)-1:'abcd'.indexOf(e.key.toLowerCase());
    const b=$('choices').children[i];
    if(b&&!b.disabled){e.preventDefault();b.click();}
  }else if(answered&&e.key==='Enter'&&!(e.target.closest&&e.target.closest('button,a,input,textarea,select'))){e.preventDefault();$('next').click();}
});
$('next').addEventListener('click',()=>{
  if(!answered)return;
  if(++index<run.length){saveGame(null);showQuestion();return;}
  answered=false;if(!deck.single&&!deck.retry)clearGame(deck.key);
  const prevBest=(!deck.single&&!deck.retry&&deck.key)?loadBests()[deck.key]:null;
  const bests=deck.retry?loadBests():saveBest(deck.key,points,run.length);
  view('result');put('result-name',deck.retry?deck.name+' · 묶음 최고 기록은 그대로':deck.name);put('score',`${run.length}문제 중 ${points}문제 정답!`);
  const rate=Math.round(points/run.length*100);
  put('result-rate',rate+'%');put('result-streak',String(bestStreak));put('result-hints',String(hints));
  put('result-grade',gradeLine(rate));
  renderRecord(prevBest);
  renderMissed();
  renderPerfect(run.length?rate===100&&!deck.single&&!deck.retry:false);
  renderRetry();
  renderNextDeck(bests);
  updateSide();
  resetShare('shared','share-url');
  const copyRecordStatus=$('copy-record-status');if(copyRecordStatus)copyRecordStatus.textContent='';
  $('share').hidden=Boolean(deck.single)||Boolean(deck.retry);
  put('share-result-question',deck.single?'친구에게 이 문제 보내기':'친구에게 마지막 문제 보내기');
  $('again').textContent=deck.random?'🎲 다른 랜덤 문제':'다시 풀기';
  $('score').focus();
});
/* 2026-12-15 새벽 3차: 결과에서 '내 최고 기록'과 이번 판을 나란히 보여 주고,
   신기록이면 축하 · 아니면 몇 문제 차이인지 알려 다음 도전 이유를 만든다. */
let recordFresh=false, recordPrevBest=null;
function renderRecord(prevBest){
  const el=$('result-record');if(!el)return;
  el.classList.remove('is-new');
  recordFresh=false;recordPrevBest=prevBest?prevBest.best:null;
  if(deck.single||deck.retry){el.hidden=true;el.textContent='';return;}
  const total=run.length;
  let text='',fresh=false;
  if(!prevBest){
    text='📌 이 묶음 첫 기록이에요 — 다음 판에서 이 기록('+points+'/'+total+')을 넘어 보세요.';
  }else if(points>Number(prevBest.best)){
    text='🏅 신기록! 내 최고 '+prevBest.best+'/'+prevBest.total+' → '+points+'/'+total;
    fresh=true;
  }else if(points===Number(prevBest.best)){
    text='내 최고 기록과 같은 '+points+'/'+total+' — 한 문제만 더 맞히면 신기록이에요.';
  }else{
    text='내 최고 '+prevBest.best+'/'+prevBest.total+'까지 '+(Number(prevBest.best)-points)+'문제 남았어요.';
  }
  el.textContent=text;
  el.hidden=false;
  el.classList.toggle('is-new',fresh);
  recordFresh=fresh;
}
/* 2026-12-11 새벽 5차: 결과에서 이번에 틀린 곳만 바로 다시 풀기 (영문 /en/guess-korea/와 같은 동작 — 묶음 최고 기록은 그대로) */
function renderRetry(){
  const btn=$('retry-missed');if(!btn)return;
  const step=$('result-step'),note=$('result-step-note');
  const missed=run.filter((q,i)=>statuses[i]==='no');
  /* 2026-12-15 새벽 5차: 기록 줄과 복습 버튼을 '다음 한 걸음' 한 칸으로 묶고,
     이 칸은 다시 풀 곳이 있을 때만 보여 준다(모두 맞혔으면 기록 줄만 남는다). */
  if(deck.single||!missed.length){btn.hidden=true;if(step)step.hidden=true;return;}
  btn.hidden=false;
  btn.textContent='틀린 곳만 다시 풀기 ('+missed.length+')';
  btn.setAttribute('aria-label','이번에 틀린 '+missed.length+'곳만 다시 풀기. 묶음 최고 기록은 그대로예요.');
  if(step)step.hidden=false;
  if(note)note.textContent=recordFresh
    ?'신기록이에요. 이번에 틀린 곳을 한 번 더 보면 다음 판이 더 편해져요.'
    :'복습은 내 최고 기록을 바꾸지 않아요 — 틀린 곳을 한 번 더 보고 새 판에 도전해 보세요.';
}
function launchRetry(ids){
  const items=ids.map(id=>itemById.get(id)).filter(Boolean);
  if(!items.length)return;
  // 복습을 다시 돌려도 처음 묶음을 기억해 결과 화면에서 그 묶음으로 돌아갈 수 있게 한다.
  const from=deck&&deck.retryFrom?deck.retryFrom:(deck&&deck.key&&!deck.retry?{key:deck.key,name:deck.name}:null);
  deck={key:'retry',name:'틀린 곳 다시 풀기',retry:true,retryFrom:from};
  run=items;index=0;points=0;answered=false;hints=0;streak=0;bestStreak=0;statuses=run.map(()=>null);
  renderSideQueue();showQuestion();
}
$('retry-missed').addEventListener('click',()=>{
  if($('result').hidden)return;
  launchRetry(run.filter((q,i)=>statuses[i]==='no').map(q=>q.id));
});
/* 2026-12-10 새벽 4차: 결과에서 이번에 틀린 곳을 지역과 함께 다시 읽기
   2026-12-12 새벽 5차: 영문 /en/guess-korea/의 'Remember it' 한 줄과 수준을 맞춰
   틀린 곳마다 짧은 문화·지역 기억 팁(items.js의 tip)을 함께 남긴다. */
function renderMissed(){
  const list=$('result-missed'),titleEl=$('result-missed-title');
  if(!list||!titleEl)return;
  const missed=run.filter((q,i)=>statuses[i]==='no');
  list.replaceChildren();
  if(!missed.length){list.hidden=true;titleEl.hidden=true;return;}
  for(const q of missed){
    const li=document.createElement('li');
    const head=document.createElement('div');head.className='rm-head';
    const strong=document.createElement('strong');strong.textContent=q.answer;
    const region=document.createElement('span');region.className='rm-region';region.textContent=q.region||'';
    head.append(strong,region);
    li.append(head);
    if(q.tip){
      const tip=document.createElement('p');tip.className='rm-tip';
      const label=document.createElement('b');label.textContent='기억하기 · ';
      tip.append(label,document.createTextNode(q.tip));
      li.append(tip);
    }
    list.append(li);
  }
  titleEl.hidden=false;
  titleEl.textContent='이번에 틀린 '+missed.length+'곳 — 지역과 한 줄 팁을 함께 다시 읽어 보세요';
  list.hidden=false;
}
function renderPerfect(isPerfect){
  const box=$('place-perfect');if(!box)return;
  box.hidden=!isPerfect;
  if(!isPerfect)return;
  const KEY='notopened.places.perfect.v1';
  let list=[];
  try{const raw=JSON.parse(localStorage.getItem(KEY));if(Array.isArray(raw))list=raw.slice(0,50);}catch{}
  if(!list.includes(deck.key)){list.push(deck.key);try{localStorage.setItem(KEY,JSON.stringify(list));}catch{}}
  put('place-perfect-sub',`이 묶음 전 문항 정답 · 만점 ${list.length}묶음`);
}
function renderNextDeck(bests){
  const link=$('next-deck');if(!link)return;
  /* 2026-12-11 새벽 6차: '틀린 곳 다시 풀기'를 마친 결과에서는 '다음 테마' 대신
     아직 틀린 곳이 있으면 약점 복습으로, 다 맞혔으면 그 묶음 재도전으로 안내한다. */
  const nextTitle=$('result-next-title');
  const weak=$('weak-deck');
  const extraWeak=$('extra-weak');
  if(weak)weak.hidden=false;
  if(extraWeak)extraWeak.hidden=false;
  if(deck.retry){
    const missed=run.filter((q,i)=>statuses[i]==='no');
    const from=deck.retryFrom;
    if(nextTitle)nextTitle.textContent=missed.length?'복습에서 남은 곳 — 다음 걸음':'복습 완료 — 다음 걸음';
    if(missed.length){
      // 첫 카드가 약점 지도로 바뀌므로 같은 목적지의 셋째 카드·아래 링크는 숨긴다.
      if(weak)weak.hidden=true;
      if(extraWeak)extraWeak.hidden=true;
      link.href='/quiz/#weakMap';
      put('next-deck-strong','🧭 약점 복습: 상식 퀴즈 약점 지도 →');
      put('next-deck-note','이번 복습에서 '+missed.length+'곳이 남았어요. 위 목록을 다시 읽고, 틀린 주제부터 상식 퀴즈로 이어 풀어 보세요.');
      return;
    }
    if(from){
      const fromDeck=DECKS.find(d=>d.key===from.key);
      const size=fromDeck?questionsFor(fromDeck).length:0;
      link.href='?set='+from.key;
      put('next-deck-strong','복습 완료 — '+from.name+' 다시 도전 →');
      put('next-deck-note',(size?size+'문제 · ':'')+'방금 복습한 사진으로 이번엔 한 번에 다 맞혀 보세요.');
      return;
    }
  }
  if(nextTitle)nextTitle.textContent='이어서 즐기기';
  const nextKey=DECK_ORDER.find(k=>!(bests[k]&&bests[k].done));
  const next=nextKey&&DECKS.find(d=>d.key===nextKey);
  if(next){
    const rec=bests[nextKey],size=questionsFor(next).length;
    link.href='?set='+nextKey;
    put('next-deck-strong','다음 테마: '+next.name+' →');
    put('next-deck-note',size+'문제 · '+(rec?'내 최고 '+rec.best+'/'+rec.total:'아직 기록 없음'));
  }else{
    const all=DECKS.find(d=>d.key==='all');
    link.href='?set=all';
    put('next-deck-strong','묶음을 모두 마쳤어요 — 23문제 한 번에 →');
    put('next-deck-note',all?questionsFor(all).length+'문제 · 전체를 몰아 풀어 보세요.':'전체 기록에 도전해 보세요.');
  }
}
$('again').addEventListener('click',()=>deck.random?launchRandom():deck.single?launchChallenge(run[0]):deck.retry?launchRetry(run.map(q=>q.id)):launch(deck.key));
const shareBase='https://notopened.com/quiz/places/';
function resetShare(status,input){
  put(status,'');$(input).hidden=true;$(input).value='';
}
async function shareLink(url,text,status,input){
  resetShare(status,input);
  try{if(navigator.share){await navigator.share({title:'여기 어디게?',text,url});put(status,'공유 창을 열었어요.');return;}}catch(e){if(e.name==='AbortError')return;}
  try{await navigator.clipboard.writeText(text+' '+url);put(status,'도전 링크를 복사했어요.');return;}catch{}
  $(input).value=url;$(input).hidden=false;$(input).focus();$(input).select();
  put(status,'아래 도전 링크를 복사해 주세요.');
}
function shareQuestion(q,status,input){
  const url=new URL(shareBase);url.searchParams.set('q',q.id);
  return shareLink(url.href,'여기 어디게? 사진 한 장 보고 나랑 같은 문제를 맞혀 봐!',status,input);
}
$('share-question').addEventListener('click',()=>shareQuestion(run[index],'question-shared','question-share-url'));
$('share-result-question').addEventListener('click',()=>shareQuestion(run[run.length-1],'shared','share-url'));
$('share').addEventListener('click',()=>{
  if(deck.single||deck.retry)return;
  const url=new URL(shareBase);url.searchParams.set('set',deck.key);
  const rate=Math.round(points/run.length*100);
  /* 2026-12-15 새벽 4차: 공유 문구에 내 최고 기록을 한 줄 더해 '넘어와 봐' 도전장으로 만든다. */
  const mine=loadBests()[deck.key];
  const bestLine=!mine?'':(recordFresh?(Number(recordPrevBest)>0?` (신기록! 이전 최고 ${recordPrevBest}/${run.length})`:' (신기록!)'):` (내 최고 ${mine.best}/${mine.total})`);
  const text=`여기 어디게? ${run.length}문제 중 ${points}개(${rate}%) 맞혔어요.${bestLine} 같은 문제에 도전해 보세요!`;
  return shareLink(url.href,text,'shared','share-url');
});
/* 2026-12-20 새벽 6차: 결과 화면의 '내 기록 문구 복사' — 상단 '나의 명소 기록' 요약 카드와 같은 문구·배지 기준.
   기존 notopened.places.visited.v1·도장 기록을 읽기만 하고 새로 저장하거나 주소를 바꾸지 않는다. */
function placeRecordText(){
  const ids=new Set(ITEMS.map(q=>q.id));
  let n=0;
  try{
    const raw=JSON.parse(localStorage.getItem('notopened.places.visited.v1')||'[]');
    if(Array.isArray(raw)) n=new Set(raw.filter(id=>ids.has(id))).size;
  }catch{}
  const total=ITEMS.length;
  const label=n>=total?'🏆 완주':n>=10?'✈️ 여행자':n>=5?'🧭 탐험가':'🌱 시작';
  return 'notopened.com 한국 명소 체크: 가 본 곳 '+n+'/'+total+'곳 ('+label+')';
}
function legacyCopyRecord(text){
  const ta=document.createElement('textarea');
  ta.value=text;ta.setAttribute('readonly','');
  ta.style.position='fixed';ta.style.top='0';ta.style.opacity='0';
  document.body.appendChild(ta);ta.select();
  let ok=false;try{ok=document.execCommand('copy');}catch{ok=false;}
  document.body.removeChild(ta);
  if(!ok) throw new Error('copy failed');
}
function copyRecordText(text){
  if(navigator.clipboard&&navigator.clipboard.writeText) return navigator.clipboard.writeText(text).catch(()=>legacyCopyRecord(text));
  return Promise.resolve().then(()=>legacyCopyRecord(text));
}
(() => {
  const btn=$('copy-record-result'), status=$('copy-record-status');
  if(!btn) return;
  btn.addEventListener('click',()=>{
    const text=placeRecordText();
    Promise.resolve().then(()=>copyRecordText(text)).then(()=>{
      if(status) status.textContent='복사했어요: '+text+' — 친구에게 붙여넣어 보내 보세요.';
    }).catch(()=>{
      if(status) status.textContent='복사하지 못했어요. 기록 문구: '+text;
    });
  });
})();
updateStamps();
if(challenge)launchChallenge(challenge);
else if(DECKS.some(x=>x.key===selected))launch(selected,true);
else renderResumes();

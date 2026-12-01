/* Still Floating: one lifecycle for PJAX, music, home decorations and shortcuts. */
(function () {
  'use strict';
  if (window.__sfRuntime) return;
  window.__sfRuntime = true;
  var node = document.getElementById('sf-config'), config;
  try { config = JSON.parse(node ? node.textContent : '{}'); } catch (_) { config = {}; }
  var songs = config.songs || [], pageSongs = config.pageSongs || {home:0,post:1,board:2,shuo:3,about:4};
  var idx = 0, wantPlay = false, audio, player, panel, nameEl, playButton, fill;
  var lastPath = '', lyrics = null, lyricsPromise, lyricTimer, typingTimer, lyricFade;
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  function key(path) {
    var p = path || location.pathname;
    try { p = decodeURIComponent(p); } catch (_) {}
    if (/^\/(?:index\.php\/?)?$/.test(p)) return 'home';
    if (p.indexOf('留言板') !== -1) return 'board';
    if (p.indexOf('碎碎念') !== -1) return 'shuo';
    if (/^\/(?:index\.php\/)?(?:about|sample-page)\/?$/.test(p)) return 'about';
    return 'post';
  }
  var RESOLVER = 'https://music-api.gdstudio.xyz/api.php';
  var METING = 'https://api.qijieya.cn/meting/?server=netease&type=url&id=';
  var RESOLVER_TIMEOUT = 6000, LOAD_TIMEOUT = 8000, SRC_TTL = 7 * 60 * 1000;
  var srcCache = Object.create(null), preferApi = Object.create(null), playSeq = 0, pendingLoad = 0, cancelLoad;
  try {
    var savedSources = JSON.parse(window.sessionStorage.getItem('sf_music_sources_v1') || '{}');
    Object.keys(savedSources).forEach(function (id) {
      var hit = savedSources[id];
      if (/^\d+$/.test(id) && hit && /^https?:\/\//.test(hit.url) && /^(outer|meting|api)$/.test(hit.via) && hit.expires > Date.now() && hit.expires <= Date.now() + SRC_TTL) srcCache[id] = hit;
    });
  } catch (_) {}
  function rememberSource(id, hit) {
    srcCache[id] = {url: hit.url, via: hit.via, expires: Date.now() + SRC_TTL};
    try { window.sessionStorage.setItem('sf_music_sources_v1', JSON.stringify(srcCache)); } catch (_) {}
  }
  function forgetSource(id) {
    delete srcCache[id];
    try { window.sessionStorage.setItem('sf_music_sources_v1', JSON.stringify(srcCache)); } catch (_) {}
  }
  function outerSource(song) { return 'https://music.163.com/song/media/outer/url?id=' + song.id + '.mp3'; }
  function metingSource(song) { return METING + encodeURIComponent(song.id) + '&br=320'; }
  function withTimeout(promise, ms, controller) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('timeout')); if (controller) controller.abort(); }, ms);
      promise.then(function (value) { clearTimeout(timer); resolve(value); }, function (error) { clearTimeout(timer); reject(error); });
    });
  }
  // NetEase's free outer chain answers 404 for VIP / licensing-restricted tracks,
  // so fall back to resolvers that hand back a playable (usually 320k) url.
  function apiSource(song, br) {
    var endpoint = RESOLVER + '?types=url&source=netease&br=' + br + '&id=' + encodeURIComponent(song.id);
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var request = fetch(endpoint, {credentials: 'omit', mode: 'cors', referrerPolicy: 'no-referrer', signal: controller ? controller.signal : undefined}).then(function (response) {
      if (!response.ok) throw new Error('resolver ' + response.status);
      return response.json();
    }).then(function (data) {
      var url = data && typeof data.url === 'string' ? data.url : '';
      if (!/^https?:\/\//.test(url)) throw new Error('resolver empty');
      return url;
    });
    return withTimeout(request, RESOLVER_TIMEOUT, controller);
  }
  function sourceSteps(song) {
    var outer = function () { return Promise.resolve({url: outerSource(song), via: 'outer'}); };
    var mirror = function () { return Promise.resolve({url: metingSource(song), via: 'meting'}); };
    var high = function () { return apiSource(song, 320).then(function (url) { return {url: url, via: 'api'}; }); };
    var low = function () { return apiSource(song, 128).then(function (url) { return {url: url, via: 'api'}; }); };
    return preferApi[song.id] ? [mirror, high, low, outer] : [outer, mirror, high, low];
  }
  function loadUrl(url, token) {
    return new Promise(function (resolve, reject) {
      if (token !== playSeq) { reject('stale'); return; }
      if (cancelLoad) cancelLoad();
      var target = audio, settled = false, timer, deadline;
      var cancel = function () { finish('stale'); };
      cancelLoad = cancel;
      pendingLoad++;
      function finish(kind) {
        if (settled) return;
        settled = true;
        pendingLoad = Math.max(0, pendingLoad - 1);
        clearTimeout(timer);
        clearTimeout(deadline);
        if (cancelLoad === cancel) cancelLoad = null;
        target.removeEventListener('error', onError);
        target.removeEventListener('playing', onPlaying);
        target.removeEventListener('progress', onProgress);
        if (kind === 'timeout') { target.pause(); target.removeAttribute('src'); target.load(); }
        if (kind === 'ok') resolve(url); else reject(kind);
      }
      function onError() { finish('error'); }
      function onPlaying() { finish('ok'); }
      function onProgress() { clearTimeout(timer); timer = setTimeout(function () { finish('timeout'); }, LOAD_TIMEOUT); }
      target.addEventListener('error', onError);
      target.addEventListener('playing', onPlaying);
      target.addEventListener('progress', onProgress);
      onProgress();
      deadline = setTimeout(function () { finish('timeout'); }, 30000);
      target.src = url;
      var promise = target.play();
      if (promise && promise.then) promise.then(function () { finish('ok'); }, function (error) {
        var name = error && error.name;
        finish(name === 'NotAllowedError' ? 'blocked' : name === 'AbortError' ? 'aborted' : 'error');
      });
    });
  }
  function coverUrl(song,size){
    if(!song.cover||!/^https:\/\/p[0-9]+\.music\.126\.net\//.test(song.cover))return '';
    var url=new URL(song.cover);url.searchParams.set('param',size+'y'+size);return url.href;
  }
  function makeCover(song,size,className){
    var wrap=document.createElement('span');wrap.className=className;wrap.setAttribute('aria-hidden','true');wrap.textContent='♪';
    var url=coverUrl(song,size*2);if(!url)return wrap;
    var img=document.createElement('img');img.src=url;img.width=size;img.height=size;img.alt='';img.setAttribute('loading','lazy');img.setAttribute('decoding','async');img.referrerPolicy='no-referrer';img.onerror=function(){img.hidden=true;};wrap.appendChild(img);return wrap;
  }
  function renderPlaylist() {
    if(panel.querySelector('.mp-items'))return;
    panel.replaceChildren();
    var header=document.createElement('div');header.className='mp-search-header';
    var input=document.createElement('input');input.type='search';input.placeholder='搜索曲名或歌手';input.setAttribute('aria-label','搜索歌单');input.className='mp-search';
    var count=document.createElement('span');count.className='mp-count';count.setAttribute('role','status');
    var items=document.createElement('div');items.className='mp-items';
    var empty=document.createElement('p');empty.textContent='没有匹配的歌曲';empty.hidden=true;empty.className='mp-empty';
    header.append(input,count);panel.append(header,items,empty);
    songs.forEach(function(song,i){
      var button=document.createElement('button');button.type='button';button.className='mp-item';button.dataset.index=String(i);
      button.dataset.search=(song.name+' '+song.artist).toLocaleLowerCase();
      var title=document.createElement('span'),artist=document.createElement('span');title.textContent=song.name;artist.textContent=song.artist;artist.className='mp-a';
      var copy=document.createElement('span');copy.className='mp-copy';copy.append(title,artist);
      button.append(makeCover(song,36,'mp-list-cover'),copy);button.onclick=function(){choose(i,true);};
      var row=document.createElement('div');row.className='mp-row';row.appendChild(button);
      if(config.writeUrls&&config.writeUrls[song.id]){var write=document.createElement('a');write.className='mp-note-link no-pjax';write.href=config.writeUrls[song.id];write.textContent='✎';write.title='写音乐笔记';write.setAttribute('aria-label','为 '+song.name+' 写音乐笔记');row.appendChild(write);}
      items.appendChild(row);
    });
    function filter(){var q=input.value.trim().toLocaleLowerCase(),n=0;items.querySelectorAll('.mp-item').forEach(function(b){b.hidden=q!==''&&b.dataset.search.indexOf(q)===-1;if(b.parentElement.classList.contains('mp-row'))b.parentElement.hidden=b.hidden;if(!b.hidden)n++;});count.textContent=n+' / '+songs.length+' 首';empty.hidden=n!==0;}
    input.addEventListener('input',filter);filter();
  }
  function showSong(message) {
    if (!nameEl || !songs[idx]) return;
    nameEl.textContent = message || songs[idx].name + ' · ' + songs[idx].artist;
    renderPlaylist();
    var currentCover=player.querySelector('.mp-current-cover'),url=coverUrl(songs[idx],64);
    if(!currentCover){currentCover=makeCover(songs[idx],32,'mp-current-cover');player.prepend(currentCover);}
    var image=currentCover.querySelector('img');
    if(url&&(!image||image.getAttribute('src')!==url)){
      var replacement=makeCover(songs[idx],32,'mp-current-cover');currentCover.replaceWith(replacement);currentCover=replacement;
    }else if(!url&&image){image.remove();}
    currentCover.title=(songs[idx].album||songs[idx].name)+' 专辑封面';
    panel.querySelectorAll('.mp-item').forEach(function(b){var yes=Number(b.dataset.index)===idx;b.classList.toggle('cur',yes);b.setAttribute('aria-current',String(yes));});
    var external=document.getElementById('mp-source');
    if(!external){external=document.createElement('a');external.id='mp-source';external.target='_blank';external.rel='noopener noreferrer';player.appendChild(external);}
    if(!external.querySelector('svg')){external.innerHTML='<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11L11 5M6 5h5v5"/></svg>';}
    var writeUrl=config.writeUrls&&config.writeUrls[songs[idx].id],writeCurrent=document.getElementById('mp-write');
    if(writeUrl){if(!writeCurrent){writeCurrent=document.createElement('a');writeCurrent.id='mp-write';writeCurrent.textContent='✎';writeCurrent.className='no-pjax';player.appendChild(writeCurrent);}writeCurrent.href=writeUrl;writeCurrent.setAttribute('aria-label','为 '+songs[idx].name+' 写音乐笔记');writeCurrent.title='写音乐笔记';}else if(writeCurrent){writeCurrent.remove();}
    external.href='https://music.163.com/song?id='+songs[idx].id;external.title='在网易云打开当前歌曲';external.setAttribute('aria-label','在网易云打开 '+songs[idx].name);
    applyBlogBg();
  }
  var BG_MODES=['default','track','space'];
  var BG_LABELS={default:'默认插画壁纸',track:'随当前歌曲专辑封面',space:'精选专辑封面（Floating in Space）'};
  var SPACE_COVER='https://p1.music.126.net/qfaNVOydweNXFsUZgdFl8w==/109951167101805244.jpg?param=1200y1200';
  function getBgMode(){try{var m=localStorage.getItem('sf_blog_bg');return BG_MODES.indexOf(m)>=0?m:'default';}catch(_){return 'default';}}
  function applyBlogBg(){
    var mode=getBgMode(),btn=document.getElementById('mp-bg-btn');
    var url='';
    if(mode==='track'&&songs[idx])url=coverUrl(songs[idx],1200)||SPACE_COVER;
    else if(mode==='space')url=SPACE_COVER;
    if(url)document.documentElement.style.setProperty('--sf-custom-bg','url("'+url+'")');
    else document.documentElement.style.removeProperty('--sf-custom-bg');
    if(btn){btn.setAttribute('data-mode',mode);btn.title='壁纸：'+BG_LABELS[mode]+'（点击切换）';btn.setAttribute('aria-label',btn.title);}
  }
  var wsState=0; // 0=未知 1=有口令 2=没有
  function ensureWorkspaceLinks(){
    if(wsState===2)return;
    if(wsState===1){injectWorkspaceLinks();return;}
    try{
      fetch("/workspace/status.php",{credentials:"same-origin",cache:"no-store"})
        .then(function(r){return r.ok?r.json():null;})
        .then(function(d){
          var ok=!!(d&&d.authorized);
          wsState=ok?1:2;
          if(ok)injectWorkspaceLinks();
        })
        .catch(function(){wsState=2;});
    }catch(_){wsState=2;}
  }
  function injectWorkspaceLinks(){
    var nav=document.querySelector('#navbar-main .navbar-nav');
    if(nav&&!nav.querySelector('.sf-ws-nav')){
      var li=document.createElement('li');li.className='nav-item sf-ws-nav';
      var a=document.createElement('a');a.className='nav-link no-pjax';a.href='https://stillfloating.top/workspace/';
      var span=document.createElement('span');span.className='nav-link-inner--text';span.textContent='工作台';
      a.appendChild(span);li.appendChild(a);nav.appendChild(li);
    }
    var left=document.getElementById('leftbar_part1_menu');
    if(left&&!left.querySelector('.sf-ws-left')){
      var item=document.createElement('div');item.className='leftbar-menu-item sf-ws-left';
      var la=document.createElement('a');la.className='no-pjax';la.href='https://stillfloating.top/workspace/';
      la.innerHTML='<i class="fa fa-terminal"></i> 工作台';
      item.appendChild(la);left.appendChild(item);
    }
  }
  var ICONS={
    prev:'<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 3.5v9M12.5 3.5L6.5 8l6 4.5z"/></svg>',
    next:'<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 3.5v9M3.5 3.5L9.5 8l-6 4.5z"/></svg>',
    play:'<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M4.5 3.2v9.6L12.5 8z"/></svg>',
    pause:'<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><rect x="4" y="3.2" width="2.8" height="9.6" rx=".8"/><rect x="9.2" y="3.2" width="2.8" height="9.6" rx=".8"/></svg>',
    list:'<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3 4.5h10M3 8h10M3 11.5h7"/></svg>',
    bg:'<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.2" y="3" width="11.6" height="10" rx="1.6"/><circle cx="5.8" cy="6.5" r="1"/><path d="M3.5 11.5l3-3 2.3 2.2 1.8-1.6 2.2 2.4"/></svg>'
  };
  function fmtTime(sec){
    if(!isFinite(sec)||sec<0)return '';
    var s=Math.floor(sec),m=Math.floor(s/60);s=s%60;
    return (m<10?'0':'')+m+':'+(s<10?'0':'')+s;
  }
  function buttonState() {
    var playing = audio && !audio.paused;
    if (player) player.classList.toggle('is-playing', !!playing);
    if (playButton) { playButton.innerHTML = wantPlay ? ICONS.pause : ICONS.play; playButton.setAttribute('aria-label', wantPlay ? '暂停' : '播放'); }
    document.dispatchEvent(new CustomEvent('sf:player-state', {detail:{id:songs[idx] ? String(songs[idx].id) : '',playing:!!playing}}));
  }
  function play() {
    if (!audio || !songs[idx]) return;
    if (audio.getAttribute('src') && !audio.error && audio.currentTime > 0) {
      // Resume where the paused track stopped instead of resolving it again.
      wantPlay = true; var resumeToken = ++playSeq;
      var resumed = audio.play();
      if (resumed && resumed.catch) resumed.catch(function (error) {
        if (resumeToken !== playSeq || !wantPlay) return;
        if (error && (error.name === 'NotAllowedError' || error.name === 'AbortError')) {
          wantPlay = false; buttonState(); showSong('点击播放 · ' + songs[idx].name); return;
        }
        forgetSource(songs[idx].id);
        audio.removeAttribute('src'); audio.load();
        play();
      });
      buttonState();
      return;
    }
    var song = songs[idx], token = ++playSeq, plan = sourceSteps(song), cached = srcCache[song.id], triedUrls = Object.create(null);
    wantPlay = true;
    buttonState();
    showSong('正在连接 · ' + song.name);
    if (cached && cached.expires > Date.now()) plan.unshift(function () { return Promise.resolve({url: cached.url, via: cached.via}); });
    next(0);
    function next(step) {
      if (token !== playSeq || !wantPlay) return;
      if (step >= plan.length) { fail(); return; }
      Promise.resolve().then(plan[step]).then(function (hit) {
        if (token !== playSeq || !wantPlay) return;
        if (!hit || !hit.url || triedUrls[hit.url]) { next(step + 1); return; }
        triedUrls[hit.url] = true;
        loadUrl(hit.url, token).then(function () {
          if (token !== playSeq) return;
          rememberSource(song.id, hit);
          preferApi[song.id] = hit.via !== 'outer';
          showSong(); buttonState();
        }, function (kind) {
          if (token !== playSeq) return;
          if (kind === 'blocked') { wantPlay = false; buttonState(); showSong('点击播放 · ' + song.name); return; }
          if (kind === 'stale') return;
          if (kind === 'aborted') { wantPlay = false; buttonState(); showSong('播放已中断 · 点击重试'); return; }
          forgetSource(song.id);
          next(step + 1);
        });
      }, function () {
        if (token === playSeq && wantPlay) next(step + 1);
      });
    }
    function fail() {
      wantPlay = false; buttonState();
      audio.removeAttribute('src');
      showSong('无法播放 · 可前往网易云 ↗');
    }
  }
  function togglePlayback() {
    if (!wantPlay) { play(); return; }
    wantPlay = false; ++playSeq;
    if (cancelLoad) cancelLoad();
    audio.pause(); showSong(); buttonState();
  }
  function choose(i, autoplay) {
    ++playSeq; if (cancelLoad) cancelLoad();
    idx = (i + songs.length) % songs.length; wantPlay = !!autoplay;
    audio.pause(); audio.removeAttribute('src'); audio.load(); fill.style.width = '0%';
    showSong(); if (autoplay) play();
  }
  function togglePanel() {
    panel.classList.toggle('open');
    var open = panel.classList.contains('open');
    document.getElementById('mp-list-btn').setAttribute('aria-expanded', String(open));
    shortcuts();
  }
  function bindPlayer() {
    var nextAudio = document.getElementById('mp-audio');
    if (!nextAudio || !songs.length) return;
    if (audio === nextAudio && audio.__sfBound) return;
    ++playSeq; if (cancelLoad) cancelLoad();
    audio = nextAudio; audio.__sfBound = true; audio.preload = 'none'; pendingLoad = 0;
    player = document.getElementById('mp-player'); panel = document.getElementById('mp-panel');
    nameEl = document.getElementById('mp-name'); fill = document.getElementById('mp-fill');
    playButton = document.getElementById('mp-play');
    if (!player || !panel || !nameEl || !fill || !playButton) return;
    player.setAttribute('aria-label', '音乐播放器');
    var actions = {'mp-prev':function(){choose(idx-1,true);},'mp-next':function(){choose(idx+1,true);},'mp-play':togglePlayback,'mp-list-btn':togglePanel};
    Object.keys(actions).forEach(function (id) { var b = document.getElementById(id); b.type = 'button'; b.onclick = actions[id]; b.setAttribute('aria-label', b.title); });
    var prevBtn = document.getElementById('mp-prev'), nextBtn = document.getElementById('mp-next'), list = document.getElementById('mp-list-btn');
    if (prevBtn) prevBtn.innerHTML = ICONS.prev;
    if (nextBtn) nextBtn.innerHTML = ICONS.next;
    if (list) { list.innerHTML = ICONS.list; list.setAttribute('aria-controls','mp-panel'); list.setAttribute('aria-expanded','false'); }
    var bgBtn = document.getElementById('mp-bg-btn');
    if (!bgBtn) {
      bgBtn = document.createElement('button'); bgBtn.id = 'mp-bg-btn'; bgBtn.type = 'button'; bgBtn.innerHTML = ICONS.bg;
      if (list) list.after(bgBtn); else player.appendChild(bgBtn);
      bgBtn.addEventListener('click', function () {
        var cur = getBgMode(), next = BG_MODES[(BG_MODES.indexOf(cur) + 1) % BG_MODES.length];
        try { localStorage.setItem('sf_blog_bg', next); } catch (_) {}
        applyBlogBg();
      });
    }
    var timeEl = document.getElementById('mp-time');
    if (!timeEl) { timeEl = document.createElement('span'); timeEl.id = 'mp-time'; timeEl.setAttribute('aria-hidden', 'true'); nameEl.after(timeEl); }
    var barEl = document.getElementById('mp-bar');
    if (barEl && !barEl.__sfSeekBound) {
      barEl.__sfSeekBound = true;
      barEl.title = '点击跳转进度';
      barEl.addEventListener('click', function (e) {
        if (!audio.duration) return;
        var rect = barEl.getBoundingClientRect();
        if (!rect.width) return;
        var ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        audio.currentTime = ratio * audio.duration;
      });
    }
    nameEl.setAttribute('role','button'); nameEl.tabIndex=0; nameEl.setAttribute('aria-label','打开歌单'); nameEl.onclick=togglePanel;
    nameEl.onkeydown=function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();togglePanel();}};
    audio.addEventListener('ended',function(){choose(idx+1,true);});
    audio.addEventListener('error',function(){
      if(pendingLoad||!wantPlay||!audio.getAttribute('src')||!songs[idx])return;
      forgetSource(songs[idx].id);
      showSong('重新连接 · '+songs[idx].name);
      play();
    });
    audio.addEventListener('play',buttonState); audio.addEventListener('pause',buttonState);
    audio.addEventListener('timeupdate',function(){
      if(audio.duration){
        fill.style.width=(audio.currentTime/audio.duration*100)+'%';
        if(timeEl)timeEl.textContent=fmtTime(audio.currentTime)+' / '+fmtTime(audio.duration);
      }else if(timeEl){timeEl.textContent='';}
    });
    showSong(); buttonState();
  }
  function shortcuts() {
    var logged = document.body.classList.contains('logged-in');
    ['admin-quick','admin-dash'].forEach(function(id){
      var b=document.getElementById(id);
      if(!logged){if(b)b.remove();return;}
      if(!b){b=document.createElement('a');b.id=id;b.title=id==='admin-quick'?'去写文章':'进入后台';b.textContent=id==='admin-quick'?'✎':'⚙';document.body.appendChild(b);}
      b.href=id==='admin-dash'?'/wp-admin/':key()==='shuo'?'/wp-admin/post-new.php?post_type=shuoshuo':'/wp-admin/post-new.php';
      b.style.visibility=panel&&panel.classList.contains('open')?'hidden':'visible';
    });
  }
  function stopDecorations() {clearTimeout(typingTimer);clearInterval(lyricTimer);clearTimeout(lyricFade);typingTimer=null;lyricTimer=null;}
  function lyricData() {
    if(lyrics)return Promise.resolve(lyrics);
    if(!config.hasLyrics || !config.lyricsUrl)return Promise.resolve([]);
    if(!lyricsPromise)lyricsPromise=fetch(config.lyricsUrl,{credentials:'omit'}).then(function(r){if(!r.ok)throw new Error('lyrics');return r.json();}).then(function(data){lyrics=Array.isArray(data)?data:[];return lyrics;}).catch(function(){lyricsPromise=null;return [];});
    return lyricsPromise;
  }
  function startDecorations() {
    if (key() !== 'home' || document.hidden) return;
    var sub=document.querySelector('.banner-subtitle'); if(!sub)return;
    var sentences=['听歌、写代码，偶尔叽里咕噜或者咕咕嘎嘎。','Have a nice life','等到春暖艳阳天，你我就相见','Talk is cheap, but music is free.'];
    function typeStart(){
      if(key()!=='home'||document.hidden)return;
      if(sub.classList.contains('typing-effect')){typingTimer=setTimeout(typeStart,300);return;}
      if(reduced.matches){sub.textContent=sentences[0];return;}
      var i=0,n=sentences[0].length,deleting=true;sub.textContent=sentences[0];
      function tick(){
        if(key()!=='home'||document.hidden||!sub.isConnected)return;
        var text=sentences[i];n+=deleting?-1:1;sub.textContent=text.slice(0,Math.max(0,n));
        var delay=deleting?50:110;
        if(!deleting&&n>=text.length){deleting=true;delay=5000;}
        if(deleting&&n<=0){deleting=false;i=(i+1)%sentences.length;delay=650;}
        typingTimer=setTimeout(tick,delay);
      }
      typingTimer=setTimeout(tick,5000);
    }
    typingTimer=setTimeout(typeStart,1000);
    lyricData().then(function(groups){
      if(key()!=='home'||document.hidden||!sub.isConnected)return;
      var group=groups[new Date().getDay()];if(!group||!group.lines||!group.lines.length)return;
      var box=document.getElementById('banner-lyric');if(!box){box=document.createElement('div');box.id='banner-lyric';box.className='banner-lyric';sub.after(box);}
      var date=new Date().toLocaleDateString('sv-SE'),storageKey='sf-lyric-'+date+'-'+new Date().getDay(),position=0;
      try{position=Number(localStorage.getItem(storageKey))||0;}catch(_){}
      function hash(text){var h=1779033703^text.length;for(var i=0;i<text.length;i++){h=Math.imul(h^text.charCodeAt(i),3432918353);h=h<<13|h>>>19;}return h>>>0;}
      var seed=hash(date+group.name),order=group.lines.map(function(_,i){return i;});
      function random(){seed|=0;seed=seed+0x6D2B79F5|0;var t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;}
      for(var i=order.length-1;i>0;i--){var j=Math.floor(random()*(i+1)),tmp=order[i];order[i]=order[j];order[j]=tmp;}
      function show(){
        var item=group.lines[order[position%order.length]];if(!item)return;
        var line=document.createElement('span'),artist=document.createElement('span');line.className='lyric-line';artist.className='lyric-artist';line.textContent='“'+item.t+'”';artist.textContent='— '+item.a;box.replaceChildren(line,artist);box.style.opacity="1";
        position++;try{localStorage.setItem(storageKey,String(position));}catch(_){}
      }
      show();clearInterval(lyricTimer);if(!reduced.matches)lyricTimer=setInterval(show,8000);
    });
  }
  var routeTimer;
  function route() {
    clearTimeout(routeTimer);
    routeTimer=setTimeout(function(){
      bindPlayer();shortcuts();ensureWorkspaceLinks();
      var path=location.pathname;
      if(path!==lastPath){
        var target=pageSongs[key()];if(audio&&songs[target])choose(target,wantPlay);lastPath=path;
        stopDecorations();startDecorations();
      }
      document.dispatchEvent(new CustomEvent('sf:route'));
    },0);
  }
  var previous=window.pjaxLoaded;
  window.pjaxLoaded=function(){try{if(typeof previous==='function')previous.apply(this,arguments);}finally{route();}};
  if(window.jQuery)window.jQuery(document).on('pjax:complete.sf pjax:end.sf',route);
  document.addEventListener('pjax:complete',route);document.addEventListener('pjax:end',route);window.addEventListener('popstate',route);
  document.addEventListener('visibilitychange',function(){stopDecorations();if(!document.hidden)startDecorations();});
  document.addEventListener('click',function(e){if(panel&&panel.classList.contains('open')&&!e.target.closest('#mp-panel')&&!e.target.closest('#mp-player')){panel.classList.remove('open');document.getElementById('mp-list-btn').setAttribute('aria-expanded','false');shortcuts();}});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&panel&&panel.classList.contains('open'))togglePanel();});
  document.addEventListener('sf:play-song',function(e){var id=e.detail&&String(e.detail.id),i=songs.findIndex(function(s){return String(s.id)===id;});if(i!==-1&&audio)choose(i,true);});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',route,{once:true});else route();
})();

/* ---------------------------------------------------------------------------
   主页背景视频
   - 默认静音自动播放（浏览器只允许静音自动播放）
   - 右下角两个小按钮：播放/暂停、声音开关
   - 点「声音」或用户主动播放时才出声（借那次点击解锁音频）
   - prefers-reduced-motion / 手机端关闭时自动不播
   - 暂停状态记在 localStorage，下次进来不会又自己响起来
   --------------------------------------------------------------------------- */
(function () {
  'use strict';

  var v = document.getElementById('homeVideo');
  if (!v) return;

  var wrap = v.closest('.home-video');
  var ctrl = document.getElementById('homeVideoCtrl');
  var btnPlay = ctrl ? ctrl.querySelector('[data-act="play"]') : null;
  var btnMute = ctrl ? ctrl.querySelector('[data-act="mute"]') : null;

  var VOL = parseFloat(v.getAttribute('data-volume') || '0.6');
  if (!(VOL >= 0 && VOL <= 1)) VOL = 0.6;

  var MOBILE_OK = !wrap || wrap.getAttribute('data-mobile') !== '0';
  var REDUCE = false;
  try { REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, val) { try { localStorage.setItem(k, val); } catch (e) {} }
  };

  // 用户主动点过声音按钮之后，就不再自动帮它开声音
  var userMuted = store.get('hvMuted') === '1';
  var allowMobile = MOBILE_OK || window.innerWidth > 767;

  function sync() {
    if (!ctrl) return;
    var playing = !v.paused && !v.ended;
    ctrl.classList.toggle('is-paused', !playing);
    ctrl.classList.toggle('is-muted', v.muted || v.volume === 0);
    btnPlay.setAttribute('aria-label', playing ? '暂停' : '播放');
    btnMute.setAttribute('aria-label', (v.muted || v.volume === 0) ? '打开声音' : '关闭声音');
  }

  function quiet() {
    // 不播放时把声音关掉，避免暂停后还有残留
    v.muted = true;
    sync();
  }

  function start(withSound) {
    if (v.ended) { try { v.currentTime = 0; } catch (e) {} }
    if (withSound) {
      v.muted = false;
      v.volume = VOL;
    }
    var p = v.play();
    if (p && p.catch) {
      p.catch(function () {
        // 带声音被拦了，退回静音再试一次
        v.muted = true;
        v.volume = VOL;
        var q = v.play();
        if (q && q.catch) q.catch(function () { sync(); });
      });
    }
  }

  function stop() {
    v.pause();
    quiet();
  }

  // 自动播放：静音，浏览器才放行
  v.muted = true;
  v.volume = VOL;

  var pausedByUser = store.get('hvPaused') === '1';

  function boot() {
    if (!allowMobile) {
      v.removeAttribute('src');
      v.load();
      if (ctrl) ctrl.style.display = 'none';
      return;
    }
    if (REDUCE || pausedByUser) { sync(); return; }
    start(false);
  }

  if (v.readyState >= 2) boot();
  else v.addEventListener('loadeddata', boot, { once: true });

  // 可选：点视频画面本身也能暂停/播放（默认关闭，避免误触）
  if (wrap && wrap.getAttribute('data-click') === '1') {
    wrap.style.pointerEvents = 'auto';
    wrap.style.cursor = 'pointer';
    wrap.addEventListener('click', function () {
      if (v.paused || v.ended) {
        store.set('hvPaused', '0');
        start(!userMuted);
      } else {
        store.set('hvPaused', '1');
        stop();
      }
      sync();
    });
  }

  if (ctrl) {
    btnPlay.addEventListener('click', function () {
      if (v.paused || v.ended) {
        store.set('hvPaused', '0');
        start(!userMuted);        // 用户主动点播放，顺便把声音打开
      } else {
        store.set('hvPaused', '1');
        stop();
      }
      sync();
    });

    btnMute.addEventListener('click', function () {
      var willUnmute = v.muted || v.volume === 0;
      v.muted = !willUnmute;
      v.volume = VOL;
      userMuted = !willUnmute;
      store.set('hvMuted', userMuted ? '1' : '0');
      if (willUnmute && v.paused && !REDUCE) start(true);
      sync();
    });

    v.addEventListener('play', sync);
    v.addEventListener('pause', sync);
    v.addEventListener('ended', sync);
    v.addEventListener('volumechange', sync);
    sync();
  }

  // 播完（loop = false）：停在最后一帧，按钮回到「播放」
  v.addEventListener('ended', function () {
    if (!v.loop) { store.set('hvPaused', '1'); quiet(); }
  });

  // 窗口跨过 768px 断点时重新判断要不要播
  var mq = window.matchMedia('(max-width: 767px)');
  function onMQ() {
    var next = MOBILE_OK || !mq.matches;
    if (next === allowMobile) return;
    allowMobile = next;
    if (!allowMobile) { stop(); v.removeAttribute('src'); v.load(); }
    else { v.src = v.querySelector('source').src; v.load(); boot(); }
  }
  if (mq.addEventListener) mq.addEventListener('change', onMQ);
  else if (mq.addListener) mq.addListener(onMQ);
})();

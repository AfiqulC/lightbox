// Shows the download button for the visitor's computer first. Runs only in the browser; sends nothing anywhere.
(function () {
  var ua = navigator.userAgent || '';
  var platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
  var mobile = /iPhone|iPad|iPod|Android/i.test(ua) || (/Mac/.test(platform) && navigator.maxTouchPoints > 1);
  var os = mobile ? 'other' : /Mac/i.test(platform) || /Mac OS X/.test(ua) ? 'mac' : /Win/i.test(platform) || /Windows/.test(ua) ? 'win' : 'other';

  document.querySelectorAll('[data-dl]').forEach(function (row) {
    var mac = row.querySelector('[data-os=mac]'), win = row.querySelector('[data-os=win]'), store = row.querySelector('[data-os=store]');
    if (store && os !== 'win') store.classList.remove('primary');
    if (store && os === 'win') { win.classList.remove('primary'); row.insertBefore(store, row.firstChild); if (mac) mac.classList.remove('primary'); return; }
    if (os === 'mac' && win) { win.classList.remove('primary'); row.insertBefore(mac, row.firstChild); }
    else if (os === 'win' && mac) { mac.classList.remove('primary'); row.insertBefore(win, row.firstChild); }
    else if (os === 'other') {
      // phones, tablets and Linux: the browser version is the easiest start
      [mac, win].forEach(function (b) { if (b) b.classList.remove('primary'); });
      var web = row.querySelector('a[href="app/"]');
      if (web) { web.classList.add('primary'); row.insertBefore(web, row.firstChild); }
    }
  });

  var card = os === 'win' ? 'win' : os === 'mac' ? 'mac-arm' : '';
  if (card) {
    var el = document.querySelector('[data-card="' + card + '"]');
    if (el) {
      el.classList.add('rec');
      var h = el.querySelector('h3'), t = document.createElement('span');
      t.className = 'tag'; t.textContent = os === 'mac' ? 'Most Macs' : 'Your computer';
      if (h) h.appendChild(t);
    }
  }
})();

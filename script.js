/* SmolRoll — vanilla JS, без зависимостей. Данные акций — реальные из VK, помечены verify. */
(function(){
  'use strict';
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function $(s,r){return (r||document).querySelector(s);}
  function $$(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s));}
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  function money(n){return new Intl.NumberFormat('ru-RU').format(n)+' ₽';}

  /* ---------- mobile nav ---------- */
  var nav=$('#nav'), toggle=$('#nav-toggle');
  function setNav(open){ if(!nav||!toggle)return; nav.classList.toggle('is-open',open); toggle.setAttribute('aria-expanded',String(open)); toggle.setAttribute('aria-label',open?'Закрыть меню':'Открыть меню'); }
  if(toggle) toggle.addEventListener('click',function(){ setNav(!nav.classList.contains('is-open')); });
  if(nav) nav.addEventListener('click',function(e){ if(e.target.closest('a')) setNav(false); });
  document.addEventListener('keydown',function(e){ if(e.key==='Escape'&&nav&&nav.classList.contains('is-open')){ setNav(false); toggle.focus(); } });

  /* ---------- reveal ---------- */
  var els=$$('.reveal');
  if('IntersectionObserver' in window && !reduceMotion){
    var io=new IntersectionObserver(function(entries){entries.forEach(function(e){if(e.isIntersecting){e.target.classList.add('is-visible');io.unobserve(e.target);}});},{threshold:.12,rootMargin:'0px 0px -8% 0px'});
    els.forEach(function(el){io.observe(el);});
  } else { els.forEach(function(el){el.classList.add('is-visible');}); }

  /* ---------- to top ---------- */
  var top=$('#to-top');
  if(top){ var onScroll=function(){top.hidden=window.scrollY<600;}; window.addEventListener('scroll',onScroll,{passive:true}); onScroll();
    top.addEventListener('click',function(){window.scrollTo({top:0,behavior:reduceMotion?'auto':'smooth'});}); }

  /* ---------- year ---------- */
  var y=$('#year'); if(y) y.textContent=String(new Date().getFullYear());

  /* ---------- real promos from VK (NOT invented; status=needs_verification) ----------
     Source: https://vk.ru/smolroll. Promo prices from posts; composition/weight NOT extracted;
     activity NOT guaranteed; NOT stackable. */
  var PROMOS=[
    {name:'Сет «Гурман»',category:'sets',promo:'GURMAN10',discount:'10%',price_promo:1296,price_base:1440},
    {name:'Сет «Люкс»',category:'sets',promo:'LUX10',discount:'10%',price_promo:1305,price_base:1450},
    {name:'Сет «Семейный»',category:'sets',promo:'FAMILY10',discount:'10%',price_promo:2159,price_base:2399},
    {name:'Сет «Ямми»',category:'sets',promo:'ЯММИ15',discount:'15%',price_promo:1079,price_base:1270},
    {name:'Сет «Маки сет-XL»',category:'sets',promo:'МАКИ10',discount:'10%',price_promo:1125,price_base:1250},
    {name:'Сет «Окинава»',category:'sets',promo:'OKI15',discount:'15%',price_promo:1352,price_base:1590},
    {name:'Сет «Киота»',category:'sets',promo:'КИОТА15',discount:'15%',price_promo:1148,price_base:1350}
  ];

  function renderPromos(cat){
    var grid=$('#promo-grid'); if(!grid) return;
    var list=PROMOS.filter(function(p){return !cat||cat==='all'||p.category===cat;});
    if(!list.length){ grid.innerHTML='<li class="promo"><p class="hint">В этой категории нет акций.</p></li>'; return; }
    grid.innerHTML=list.map(function(p){
      return '<li class="promo">'+
        '<h3>'+esc(p.name)+'</h3>'+
        '<div class="price"><strong>'+money(p.price_promo)+'</strong> <s>'+money(p.price_base)+'</s> <span class="tag-verify">−'+esc(p.discount)+'</span></div>'+
        '<div class="meta">Промокод <code>'+esc(p.promo)+'</code> · не суммируется с другими акциями</div>'+
        '<a class="btn btn-secondary" href="#menu">Перейти к меню</a>'+
      '</li>';
    }).join('');
  }

  /* ---------- category tabs (real filtering; no invented dishes) ---------- */
  var tabs=$('#cat-tabs');
  var activeCat='sets'; // promos are sets; default show sets in promos
  renderPromos('sets');
  // sync menu tab default
  if(tabs){ $$('.tab',tabs).forEach(function(t){var on=t.getAttribute('data-cat')==='sets';t.classList.toggle('is-active',on);t.setAttribute('aria-selected',String(on));}); }
  if(tabs){
    tabs.addEventListener('click',function(e){
      var btn=e.target.closest('.tab'); if(!btn) return;
      var cat=btn.getAttribute('data-cat')||'all';
      $$('.tab',tabs).forEach(function(t){var on=t===btn;t.classList.toggle('is-active',on);t.setAttribute('aria-selected',String(on));});
      renderPromos(cat);
    });
    tabs.addEventListener('keydown',function(e){
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft') return;
      var list=$$('.tab',tabs); var i=list.indexOf(document.activeElement); if(i<0)return;
      e.preventDefault(); var n=(e.key==='ArrowRight')?(i+1)%list.length:(i-1+list.length)%list.length; list[n].focus(); list[n].click();
    });
  }
  /* ---------- data-driven catalog from menu.json (honest; loading/empty/error) ---------- */
  function renderMenuItems(items){
    var ul=$('#menu-items'); if(!ul) return;
    var empty=$('#menu-empty');
    items=(items||[]).filter(function(x){return x&&x.name;});
    if(!items.length){ ul.innerHTML=''; ul.hidden=true; if(empty)empty.hidden=false; return; }
    if(empty)empty.hidden=true; ul.hidden=false;
    ul.innerHTML=items.map(function(it,n){
      var price=(typeof it.price==='number')?money2(it.price):'';
      var photo=it.photo||it.photo_local||null;
      var isFree=it.free||it.is_free;
      var img=photo?('<img class="ph" src="'+esc(photo)+'" alt="'+esc(it.name)+'" loading="lazy" onerror="this.remove()">'):'';
      var details=[];
      if(it.composition)details.push('Состав: '+it.composition);
      if(it.weight)details.push('Вес: '+it.weight);
      return '<li class="card'+(isFree?' card-free':'')+'" data-mi="'+n+'">'+
        '<div class="card-media">'+(isFree?'<span class="card-badge card-badge-free">Бесплатно</span>':(it.category?('<span class="card-badge">'+esc(it.category)+'</span>'):''))+img+
          (photo?'':'<svg viewBox="0 0 120 150" preserveAspectRatio="xMidYMid slice" role="img" aria-label="'+esc(it.name)+'"><rect width="120" height="150" fill="#2A2622"/><text x="60" y="80" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="10" fill="#9A948A">SmolRoll</text></svg>')+
        '</div>'+
        '<div class="card-body">'+
          '<span class="card-cat">'+esc(it.category||'Меню')+(it.size?(' · '+esc(it.size)):'')+'</span>'+
          '<h3 class="card-title">'+esc(it.name)+'</h3>'+
          (details.length?'<span class="card-meta">'+esc(details.join(' · '))+'</span>':'')+
          '<div class="card-price"><span class="price">'+price+'</span>'+(it.old_price?(' <s class="price-old">'+money2(it.old_price)+'</s>'):'')+'</div>'+
          '<div class="card-actions"><button class="btn btn-primary" type="button" data-add-item="'+n+'">В корзину</button></div>'+
          '</div>'+
        '</div></li>';
    }).join('');
    ul.__items=items;
  }

  async function loadMenu(){
    var ul=$('#menu-items'); if(!ul) return;
    ul.hidden=false; ul.setAttribute('aria-busy','true'); ul.innerHTML='<li class="menu-loading hint">Загрузка меню…</li>';
    var empty=$('#menu-empty'); if(empty)empty.hidden=true;
    try{
      var res=await fetch('menu.json',{cache:'no-cache'}); if(!res.ok) throw new Error('HTTP '+res.status);
      var data=await res.json();
      var full=(data.items||[]).map(function(it){ var c=categorize(it); it.category=c.label; it.catKey=c.key; it.category_note='best-effort'; return it; });
      var ul=$('#menu-items'); if(ul) ul.__allItems=full;
      renderMenuItems(full);
    }catch(err){
      ul.innerHTML='<li class="menu-error" role="alert"><strong>Не удалось загрузить меню.</strong> Откройте меню в <a href="https://vk.ru/market-218176335" target="_blank" rel="noopener">VK-маркете SmolRoll</a> или позвоните. <button type="button" class="btn btn-secondary" id="menu-retry">Повторить</button></li>';
      ul.hidden=false; if(empty)empty.hidden=true;
      var rb=$('#menu-retry'); if(rb) rb.addEventListener('click',loadMenu);
    }finally{ ul.setAttribute('aria-busy','false'); }
  }

  var menuItemsEl=$('#menu-items');
  if(menuItemsEl){
    menuItemsEl.addEventListener('click',function(e){ var b=e.target.closest('[data-add-item]'); if(!b)return;
      var it=(menuItemsEl.__items||[])[parseInt(b.getAttribute('data-add-item'),10)]; if(!it)return;
      addToCart({name:it.name,price:typeof it.price==='number'?it.price:0,source:it.source||''}); });
  }

  /* =====================================================
     CART + ORDERING ON THIS SITE (honest; NO fake checkout; NO payment; NO invented items)
     Order goes to a configurable data-endpoint AND/OR composed for a real SmolRoll channel.
     ===================================================== */
  var CART_KEY='smolroll_cart_v1';
  var cartOpenBtn=$('#cart-open'), cartCloseBtn=$('#cart-close'), cartOverlay=$('#cart-overlay'), cartDrawer=$('#cart-drawer');

  function cart(){ try{ return JSON.parse(localStorage.getItem(CART_KEY))||[]; }catch(e){ return []; } }
  function saveCart(c){ try{ localStorage.setItem(CART_KEY,JSON.stringify(c)); }catch(e){} renderCart(); updateCartCount(); }

  function updateCartCount(){ var el=$('#cart-count'); if(el) el.textContent=String(cart().length); }
  function money2(n){ return new Intl.NumberFormat('ru-RU').format(n)+' ₽'; }

  var toastTimer;
  function showToast(text){
    var old=document.querySelector('.toast'); if(old) old.remove();
    var t=document.createElement('div'); t.className='toast'; t.setAttribute('role','status'); t.textContent=text||'Добавлено в корзину';
    document.body.appendChild(t);
    requestAnimationFrame(function(){ t.classList.add('is-visible'); });
    clearTimeout(toastTimer);
    toastTimer=setTimeout(function(){ t.classList.remove('is-visible'); setTimeout(function(){ t.remove(); },200); },1600);
  }

  function addToCart(item){
    if(!item||!item.name) return;
    // free items can only be added when the cart already contains something
    if((item.free===true || item.price===0) && cart().length===0){
      showToast('Сначала добавьте что-то в корзину');
      return;
    }
    var c=cart();
    // second-hand/VK market: don't silently duplicate identical unique items; here we add qty
    var key=(item.name+'|'+(item.price||'')).toLowerCase();
    var existing=c.filter(function(i){return (i.name+'|'+(i.price||'')).toLowerCase()===key;})[0];
    if(existing){ existing.qty=(existing.qty||1)+1; } else { c.push({name:item.name,price:item.price||0,qty:1,note:item.note||'',source:item.source||'',verify:true}); }
    saveCart(c); showToast(item.name);
  }

  function removeFromCart(idx){ var c=cart(); c.splice(idx,1); saveCart(c); }
  function changeQty(idx,delta){ var c=cart(); if(!c[idx])return; c[idx].qty=Math.max(1,(c[idx].qty||1)+delta); saveCart(c); }
  function clearCart(){ saveCart([]); }

  function cartTotal(){ return cart().reduce(function(s,i){return s+(i.price||0)*(i.qty||1);},0); }

  function orderText(data){
    var c=cart(); var lines=c.map(function(i,n){return (n+1)+'. '+i.name+' × '+(i.qty||1)+(i.price?(' — '+money2(i.price*(i.qty||1))):'');});
    return 'Заказ с сайта SmolRoll:\n'+
      lines.join('\n')+'\nИтого: '+money2(cartTotal())+'\n\n'+
      'Адрес доставки: '+(data.address||'—')+'\nКомментарий к заказу: '+(data.comment||'—')+'\n'+
      'Адрес магазина: ул. Витебская, 27 / ул. Рыленкова, 77Б, Смоленск';
  }

  function renderCart(){
    var body=$('#cart-body'), foot=$('#cart-foot'); if(!body||!foot) return;
    var c=cart();
    if(!c.length){
      body.innerHTML='<div class="cart-empty"><div class="cart-empty-ic" aria-hidden="true">🛒</div><h3>Корзина пуста</h3><p class="hint">Добавьте блюда из меню или бесплатные добавки. Полное меню — в VK-маркете SmolRoll.</p></div>';
      foot.innerHTML='<button class="btn btn-primary" type="button" id="empty-add-items">Добавить товары</button>';
      return;
    }
    body.innerHTML=c.map(function(i,n){
      var priceOne=money2(i.price||0);
      var priceRow=money2((i.price||0)*(i.qty||1));
      return '<div class="cart-row" data-row="'+n+'">'+
        '<div class="cart-row-main">'+
          '<div class="cart-row-name">'+esc(i.name)+'</div>'+
          '<div class="cart-row-note">'+priceOne+(i.note?(' · '+esc(i.note)):'')+'</div>'+
        '</div>'+
        '<div class="cart-row-qty"><button type="button" data-qty="-1" data-i="'+n+'" aria-label="Меньше">−</button>'+
          '<span aria-live="polite">'+(i.qty||1)+'</span><button type="button" data-qty="1" data-i="'+n+'" aria-label="Больше">+</button></div>'+
        '<div class="cart-row-price">'+priceRow+'</div>'+
        '<button class="cart-row-remove" type="button" data-remove="'+n+'" aria-label="Удалить позицию">✕</button>'+
      '</div>';
    }).join('');
    foot.innerHTML=
      '<div class="cart-summary">'+
        '<div class="cart-summary-row"><span>Позиций</span><span>'+c.length+'</span></div>'+
        '<div class="cart-summary-row cart-summary-total"><span>Итого (примерно)</span><strong>'+money2(cartTotal())+'</strong></div>'+
        '<p class="hint">После оформления магазин свяжется с вами.</p>'+
      '</div>'+
      orderFormHTML()+
      '<button class="btn btn-ghost cart-clear" type="button" id="cart-clear">Очистить корзину</button>';
  }

  function orderFormHTML(){
    return '<form class="order-form" id="order-form" novalidate data-endpoint="">'+
      '<h3>Оформить заказ</h3>'+
      '<p class="hint">Оставьте только <strong>комментарий к заказу</strong> и <strong>адрес доставки</strong>.</p>'+
      '<label>Адрес доставки <input name="address" type="text" autocomplete="street-address" placeholder="Город, улица, дом, квартира"></label>'+
      '<label>Комментарий к заказу <textarea name="comment" rows="3" placeholder="Удобное время, подъезд, пожелания…"></textarea></label>'+
      '<p class="order-status" id="order-status" role="status" aria-live="polite" hidden></p>'+
      '<button class="btn btn-primary" type="submit">Оформить заказ</button>'+
      '<button class="btn btn-secondary" type="button" id="order-copy">Скопировать заказ</button>'+
      '<p class="hint">Без оплаты и без фейкового checkout. Контакт для подтверждения — укажите в комментарии или используйте реальный канал. Также можно заказать напрямую: <a href="https://vk.ru/market-218176335" target="_blank" rel="noopener">VK-маркет</a>, <a href="https://t.me/smolroll_bot" target="_blank" rel="noopener">Telegram</a>, <a href="tel:+74812565535">телефон</a>.</p>'+
      '</form>';
  }

  function copyText(text,btn){ var done=function(){if(btn){var o=btn.textContent;btn.textContent='Скопировано ✓';setTimeout(function(){btn.textContent=o;},1500);}};
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done).catch(function(){done();});} else done(); }

  function openCart(){ if(!cartDrawer)return; renderCart(); cartDrawer.hidden=false; if(cartOverlay)cartOverlay.hidden=false; document.body.style.overflow='hidden'; var c=cartCloseBtn; if(c)c.focus(); }
  function closeCart(){ if(!cartDrawer)return; cartDrawer.hidden=true; if(cartOverlay)cartOverlay.hidden=true; document.body.style.overflow=''; if(cartOpenBtn)cartOpenBtn.focus(); }

  if(cartOpenBtn) cartOpenBtn.addEventListener('click',openCart);
  if(cartCloseBtn) cartCloseBtn.addEventListener('click',closeCart);
  if(cartOverlay) cartOverlay.addEventListener('click',closeCart);
  document.addEventListener('keydown',function(e){ if(e.key==='Escape'&&cartDrawer&&!cartDrawer.hidden) closeCart(); });

  // drawer delegation
  if(cartDrawer){
    cartDrawer.addEventListener('click',function(e){
      var rm=e.target.closest('[data-remove]'); if(rm){ removeFromCart(parseInt(rm.getAttribute('data-remove'),10)); return; }
      var q=e.target.closest('[data-qty]'); if(q){ changeQty(parseInt(q.getAttribute('data-i'),10),parseInt(q.getAttribute('data-qty'),10)); return; }
      var cl=e.target.closest('#cart-clear'); if(cl){ clearCart(); return; }
      if(e.target.closest('#empty-add-items')){
        closeCart();
        var menu=document.getElementById('menu');
        if(menu)menu.scrollIntoView({behavior:reduceMotion?'auto':'smooth'});
      }
    });
    // order form submit (bound on drawer since form re-rendered)
    cartDrawer.addEventListener('submit',function(e){
      var form=e.target; if(!form||form.id!=='order-form') return; e.preventDefault();
      var status=form.querySelector('#order-status');
      var q=function(n){ return form.querySelector('[name="'+n+'"]'); };
      var s=function(kind,html){ if(status){status.hidden=false;status.className='order-status '+kind;status.innerHTML=html;} };
      // simplified ordering: only delivery address + order comment
      var data={address:((q('address')&&q('address').value)||'').trim(),comment:((q('comment')&&q('comment').value)||'').trim()};
      var text=orderText(data);
      var endpoint=(form.getAttribute('data-endpoint')||window.ORDER_ENDPOINT||'').trim();
      s('info','Готовим заказ…');
      if(!endpoint){
        // honest offline mode: no fake success; provide copy + real channel
        s('ok','<strong>Заказ собран, но не отправлен автоматически.</strong> Скопируйте текст и отправьте в реальный канал SmolRoll. Оплата не принимается; цены/наличие подтвердит магазин.');
        // also expose copy
        var copyBtn=form.querySelector('#order-copy');
        form.dataset.preparedText=text;
        return;
      }
      // real endpoint mode
      var btn=form.querySelector('[type=submit]'); if(btn)btn.disabled=true;
      fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cart:cart(),data:data})})
        .then(function(res){ if(!res.ok) throw new Error('HTTP '+res.status); s('ok','<strong>Заказ отправлен.</strong> Магазин подтвердит цену/наличие. Оплата не принимается.'); clearCart(); })
        .catch(function(){ s('err','Не удалось отправить. Скопируйте заказ или позвоните.'); })
        .finally(function(){ if(btn)btn.disabled=false; });
    });
    cartDrawer.addEventListener('click',function(e){
      var copy=e.target.closest('#order-copy'); if(!copy)return;
      var form=copy.closest('#order-form'); var text=form&&form.dataset.preparedText;
      if(!text && form){
        var q=function(n){ return form.querySelector('[name="'+n+'"]'); };
        text=orderText({address:((q('address')&&q('address').value)||'').trim(),comment:((q('comment')&&q('comment').value)||'').trim()});
      }
      copyText(text||'',copy);
    });
  }

  updateCartCount(); renderCart();
  if($('#menu-items')) loadMenu();
  // free-item cards
  document.addEventListener('click',function(e){ var fb=e.target.closest('[data-add-free]'); if(fb) addToCart({name:fb.getAttribute('data-add-free'),price:0,note:'',source:'VK'}); });

  /* =====================================================
     ACCOUNTS (honest shell). 
     ⚠️ NOT real authentication. Static site, no backend.
     - Phone registration form exists, but SMS/OTP is NOT sent and phone is NOT verified.
     - Profile stored only in localStorage on this device/browser; not secure; not synced; no real session.
     - No passwords. No payment. No personal data sent anywhere.
     - For REAL accounts + verified phone, connect a backend + SMS/OTP provider (see ACCOUNTS.md).
     ===================================================== */
  var ACC_KEY='smolroll_account_v1';
  var accOpenBtn=$('#account-open'), accCloseBtn=$('#account-close'), accOverlay=$('#account-overlay'), accDrawer=$('#account-drawer');

  function account(){ try{ return JSON.parse(localStorage.getItem(ACC_KEY))||null; }catch(e){ return null; } }
  function saveAccount(a){ try{ localStorage.setItem(ACC_KEY,JSON.stringify(a)); }catch(e){} renderAccount(); }
  function clearAccount(){ try{ localStorage.removeItem(ACC_KEY); }catch(e){} renderAccount(); }

  function renderAccount(){
    var body=$('#account-body'); if(!body) return;
    var a=account();
    var warn='<p class="account-warn" role="note"><strong>Демо-аккаунт.</strong> Сайт статичный, без backend. Это <strong>не настоящая авторизация</strong>: номер телефона <strong>НЕ проверяется</strong> (SMS/OTP не отправляются), данные хранятся <strong>только в этом браузере</strong> (localStorage), не отправляются никуда, <strong>не защищены</strong> и не синхронизируются. Для реальных аккаунтов нужен backend + SMS-провайдер (см. ACCOUNTS.md).</p>';
    if(a){
      body.innerHTML=
        '<div class="account-user"><div><strong>'+esc(a.name||'Без имени')+'</strong><div class="hint">'+esc(a.phone||'')+'</div></div>'+
        '<span class="tag-verify">не подтверждён</span></div>'+
        warn+
        '<p class="hint">Телефон <strong>не верифицирован</strong>. Заказы по-прежнему оформляются честно, без оплаты.</p>'+
        '<button class="btn btn-secondary" type="button" id="account-logout">Выйти (удалить локальный профиль)</button>';
      var out=$('#account-logout'); if(out) out.addEventListener('click',clearAccount);
      return;
    }
    body.innerHTML=
      '<p class="hint">Регистрация по номеру телефона. <strong>Сейчас это локальная демо-оболочка</strong>, не настоящий аккаунт.</p>'+
      warn+
      '<form class="order-form" id="account-form" novalidate>'+
        '<label>Имя <input name="name" type="text" autocomplete="name" minlength="2"></label>'+
        '<label>Телефон * <input name="phone" type="tel" required autocomplete="tel" placeholder="+7 …"></label>'+
        '<label class="check-row"><input type="checkbox" name="consent" required> Согласен(а) на обработку данных для регистрации. <span class="req" aria-hidden="true">*</span></label>'+
        '<p class="order-status" id="account-status" role="status" aria-live="polite" hidden></p>'+
        '<button class="btn btn-primary" type="submit" id="account-submit">Зарегистрироваться</button>'+
      '</form>'+
      '<p class="hint" id="account-otp-note">Код подтверждения (SMS/OTP) <strong>не отправляется</strong> — провайдер не подключён; номер остаётся <strong>неподтверждённым</strong>. Вход по номеру на других устройствах не работает.</p>';
  }

  function openAccount(){ if(!accDrawer)return; renderAccount(); accDrawer.hidden=false; if(accOverlay)accOverlay.hidden=false; document.body.style.overflow='hidden'; if(accCloseBtn)accCloseBtn.focus(); }
  function closeAccount(){ if(!accDrawer)return; accDrawer.hidden=true; if(accOverlay)accOverlay.hidden=true; document.body.style.overflow=''; if(accOpenBtn)accOpenBtn.focus(); }

  if(accOpenBtn) accOpenBtn.addEventListener('click',openAccount);
  if(accCloseBtn) accCloseBtn.addEventListener('click',closeAccount);
  if(accOverlay) accOverlay.addEventListener('click',closeAccount);
  document.addEventListener('keydown',function(e){ if(e.key==='Escape'&&accDrawer&&!accDrawer.hidden) closeAccount(); });

  if(accDrawer){
    accDrawer.addEventListener('submit',function(e){
      var form=e.target; if(!form||form.id!=='account-form') return; e.preventDefault();
      var status=form.querySelector('#account-status');
      var s=function(kind,html){ if(status){status.hidden=false;status.className='order-status '+kind;status.innerHTML=html;} };
      var name=((form.querySelector('[name=name]')||{}).value||'').trim();
      var phoneEl=form.querySelector('[name=phone]'); var phone=((phoneEl&&phoneEl.value)||'').trim();
      var consent=form.querySelector('[name=consent]');
      if(phone.replace(/\\D/g,'').length<10){ s('err','Введите корректный телефон.'); if(phoneEl)phoneEl.focus(); return; }
      if(!consent||!consent.checked){ s('err','Нужно согласие на обработку данных.'); return; }
      // honest local-only registration; NO SMS, NO verification, NO backend
      // saveAccount re-renders the drawer into the logged-in view; show success there
      saveAccount({ name:name, phone:phone, verified:false, createdAt:Date.now(), mode:'local-demo', justSaved:true });
      var body=$('#account-body');
      if(body){ body.insertAdjacentHTML('afterbegin','<p class="order-status ok" role="status">Локальный профиль сохранён. Номер <strong>не подтверждён</strong> (SMS/OTP не отправлялись).</p>'); }
    });
  }

  renderAccount();

  /* ---------- real menu search + found count + scroll progress + cart feedback ---------- */
  /* categorized by source VK market sections; best-effort mapping */
  function categorize(it){
    if(it.free===true || it.price===0) return {key:'free',label:'Бесплатно'};
    var n=(it.name||'').toLowerCase();
    function has(){ for(var i=0;i<arguments.length;i++) if(n.indexOf(arguments[i])!==-1) return true; return false; }
    var pizzaNames=['карбонара','сицилия','маргарита','сыра','мясное ассорти','бекон','пепперони','феликс','сезона','морская','фурия','гавайская','4 сезона','мексикан'];
    if(has('пицца') || pizzaNames.some(function(x){return n===x||n.indexOf(x)!==-1 && x.length>4;})) return {key:'pizza',label:'Пицца'};
    if(has('маки','с огурцом')) return {key:'maki',label:'Маки'};
    if(has('запечен')) return {key:'zapech',label:'Роллы запеченные'};
    if(has('темпура')) return {key:'fried',label:'Роллы жаренные'};
    if(has('гункан')) return {key:'gunkan',label:'Гунканы'};
    if(has('поке')) return {key:'poke',label:'Поке'};
    if(has('удон','вок','паста')) return {key:'wok',label:'Вок'};
    if(has('суп','том ям')) return {key:'soup',label:'Суп'};
    if(has('суши','нигири')) return {key:'sushi',label:'Суши'};
    if(has('закуска','стрипсы','наггетсы','крылышки','картофель','луковые','шарики','соус','сырные','хрустящий','кольца','фри','беконом','куриные','моцарелла','снежная креветка')) return {key:'snacks',label:'Закуски'};
    if(has('сет','комбо','гурман','семейный','люкс','ямми','гармония','окинава','ассорти','магия','фантазия','оригами','мегахит','вечеринка','хита','большой компании','для двоих','для большой','маги','калифорния')) return {key:'sets',label:'Сеты'};
    return {key:'other',label:'Другое'};
  }

  var currentCat='all';
  function filterMenuItems(q){
    var ul=$('#menu-items'); if(!ul) return;
    var items=ul.__allItems||ul.__items||[];
    var query=(q||'').trim().toLowerCase();
    var filtered=items.filter(function(it){
      var okCat=(currentCat==='all'||it.catKey===currentCat);
      var okQ=!query||(it.name||'').toLowerCase().indexOf(query)!==-1;
      return okCat && okQ;
    });
    var found=$('#menu-found');
    if(filtered.length===0 && (query || currentCat!=='all')){
      ul.hidden=false; var empty=$('#menu-empty'); if(empty)empty.hidden=true;
      ul.innerHTML='<li class="menu-empty"><strong>Ничего не найдено</strong>'+(query?(' по запросу «'+esc(q)+'»'):'')+'. Попробуйте другое.</li>';
    } else {
      renderMenuItems(filtered);
    }
    if(found){ found.textContent=(query?('Найдено: '+filtered.length+' из '+items.length):(items.length+' позиций')); }
  }
  var searchInput=$('#menu-search-input');
  if(searchInput){ searchInput.addEventListener('input',function(){ filterMenuItems(searchInput.value); }); }

  // submenu filter
  var subtabs=$('#menu-subtabs');
  if(subtabs){
    subtabs.addEventListener('click',function(e){
      var btn=e.target.closest('.tab'); if(!btn) return;
      currentCat=btn.getAttribute('data-cat')||'all';
      $$('.tab',subtabs).forEach(function(t){ var on=t===btn; t.classList.toggle('is-active',on); t.setAttribute('aria-pressed',String(on)); });
      filterMenuItems(searchInput?searchInput.value:'');
    });
    subtabs.addEventListener('keydown',function(e){
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft') return;
      var list=$$('.tab',subtabs); var i=list.indexOf(document.activeElement); if(i<0)return;
      e.preventDefault(); var n=(e.key==='ArrowRight')?(i+1)%list.length:(i-1+list.length)%list.length; list[n].focus(); list[n].click();
    });
  }
  // after menu loads, set found count
  var ul=$('#menu-items');
  if(ul){
    var mo=new MutationObserver(function(){
      var found=$('#menu-found'); var items=ul.__items||[];
      if(found && !searchInput?.value && items.length) found.textContent=items.length+' позиций';
    });
    mo.observe(ul,{childList:true});
  }

  function bumpCart(){ var cc=$('#cart-count'); if(!cc)return; cc.classList.remove('is-bumped'); void cc.offsetWidth; cc.classList.add('is-bumped'); setTimeout(function(){cc.classList.remove('is-bumped');},380); }
  function btnFeedback(b){ if(!b)return; b.classList.remove('is-added'); void b.offsetWidth; b.classList.add('is-added'); setTimeout(function(){b.classList.remove('is-added');},900); }

  // hook feedback to add-to-cart paths without rewriting data logic
  document.addEventListener('click',function(e){
    var b=e.target.closest('[data-add-item],[data-add-free],[data-add-promo]');
    if(b){ bumpCart(); btnFeedback(b); }
  });

  var progressEl=$('#scroll-progress');
  function updateProgress(){
    if(!progressEl)return;
    var doc=document.documentElement;
    var max=doc.scrollHeight-window.innerHeight;
    var p=max>0?(window.scrollY/max)*100:0;
    progressEl.style.width=Math.min(100,Math.max(0,p))+'%';
  }
  window.addEventListener('scroll',updateProgress,{passive:true});
  window.addEventListener('resize',updateProgress,{passive:true});
  updateProgress();

})();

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
  var PROMOS=[];

  function promoDiscountText(p){
    if(p.discount_type==='percent')return '−'+p.discount_value+'%'+(p.max_discount?(' (макс. '+money(p.max_discount)+')'):'');
    return '−'+money(p.discount_value);
  }

  function renderPromos(cat){
    var grid=$('#promo-grid'); if(!grid) return;
    var list=PROMOS.filter(function(p){return !cat||cat==='all'||p.category===cat||!p.category;});
    if(!list.length){ grid.innerHTML='<li class="promo"><p class="hint">Активных акций сейчас нет. Загляните позже.</p></li>'; return; }
    grid.innerHTML=list.map(function(p){
      var title=p.description||p.item_name||('Промокод '+p.code);
      return '<li class="promo">'+
        '<h3>'+esc(title)+'</h3>'+
        '<div class="price"><span class="tag-verify">'+esc(promoDiscountText(p))+'</span>'+(p.item_price?(' <strong>'+money(p.item_price)+'</strong>'):'')+'</div>'+
        '<div class="meta">Промокод <code>'+esc(p.code)+'</code>'+(p.min_order?(' · от '+money(p.min_order)):'')+' · не суммируется</div>'+
        '<button class="btn btn-primary" type="button" data-promo-add="'+esc(p.code)+'" data-promo-item="'+(p.menu_item_id||'')+'"'+(p.in_stock===0?' disabled':'')+'>Добавить и применить</button>'+
      '</li>';
    }).join('');
  }

  async function loadPromosFromApi(){
    try{
      var res=await fetch('/api/orders/promotions/active',{cache:'no-cache'});
      if(!res.ok)throw new Error('HTTP '+res.status);
      PROMOS=await res.json();
    }catch(e){ PROMOS=[]; }
    renderPromos('all');
  }

  /* ---------- category tabs (real filtering; no invented dishes) ---------- */
  var promoTabs=$('#cat-tabs'); // legacy promo tabs, may not exist in new design
  var activeCat='all';
  loadPromosFromApi(); // renders 'all' inside
  // sync menu tab default (for promo tabs if they exist)
  if(promoTabs){ $$('.tab',promoTabs).forEach(function(t){var on=t.getAttribute('data-cat')==='sets';t.classList.toggle('is-active',on);t.setAttribute('aria-selected',String(on));}); }
  if(promoTabs){
    promoTabs.addEventListener('click',function(e){
      var btn=e.target.closest('.tab'); if(!btn) return;
      var cat=btn.getAttribute('data-cat')||'all';
      $$('.tab',promoTabs).forEach(function(t){var on=t===btn;t.classList.toggle('is-active',on);t.setAttribute('aria-selected',String(on));});
      renderPromos(cat);
    });
    promoTabs.addEventListener('keydown',function(e){
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft') return;
      var list=$$('.tab',promoTabs); var i=list.indexOf(document.activeElement); if(i<0)return;
      e.preventDefault(); var n=(e.key==='ArrowRight')?(i+1)%list.length:(i-1+list.length)%list.length; list[n].focus(); list[n].click();
    });
  }
  /* ---------- data-driven catalog from menu.json (honest; loading/empty/error) ---------- */
  function renderMenuItems(items, reviewsByItem){
    var ul=$('#menu-items'); if(!ul) return;
    reviewsByItem=reviewsByItem||ul.__reviews||{};
    var empty=$('#menu-empty');
    items=(items||[]).filter(function(x){return x&&x.name;});
    if(!items.length){ ul.innerHTML=''; ul.hidden=true; if(empty)empty.hidden=false; return; }
    if(empty)empty.hidden=true; ul.hidden=false;
    ul.innerHTML=items.map(function(it,n){
      var price=(typeof it.price==='number')?money2(it.price):'';
      var photo=it.image_url||it.photo||it.photo_local||null;
      var isFree=it.free||it.is_free;
      var inStock=it.in_stock!==0&&it.in_stock!=='0';
      var badges=[];
      if(it.is_hit)badges.push('<span class="menu-badge menu-badge-hit">Хит</span>');
      if(it.is_new)badges.push('<span class="menu-badge menu-badge-new">Новинка</span>');
      if(it.is_spicy)badges.push('<span class="menu-badge menu-badge-spicy">Острое</span>');
      if(it.is_vegetarian)badges.push('<span class="menu-badge menu-badge-veg">Вегетарианское</span>');
      if(!inStock)badges.push('<span class="menu-badge menu-badge-out">Нет в наличии</span>');
      var badgesHtml=badges.length?'<span class="menu-badges-wrap">'+badges.join('')+'</span>':'';
      var img=photo?('<img class="ph" src="'+esc(photo)+'" alt="'+esc(it.name)+'" loading="lazy" onerror="this.remove()"'+(it.image_srcset?' srcset="'+esc(it.image_srcset)+'" sizes="(max-width:600px) 50vw, 300px"':'')+'>'):'';
      var details=[];
      if(it.composition)details.push('Состав: '+it.composition);
      if(it.weight)details.push('Вес: '+it.weight);
      var reviews=(reviewsByItem&&reviewsByItem[it.id])||[];
      var avgRating=reviews.length?(reviews.reduce(function(s,r){return s+(r.rating||0);},0)/reviews.length).toFixed(1):'';
      var reviewsHtml=reviews.map(function(r){
        return '<div class="review-item" style="font-size:.75rem;color:var(--ink-faint);margin-top:4px">'+
          '<strong>'+esc(r.user_name||'Гость')+'</strong> '+r.rating+'★ '+esc(r.text||'')+'</div>';
      }).join('');
      var addReviewBtn='<button type="button" class="btn btn-secondary" style="font-size:.7rem;padding:4px 8px;margin-top:4px" data-add-review="'+it.id+'">Оставить отзыв</button>';
      var ratingDisplay=avgRating?('<span style="color:var(--accent);font-weight:700;margin-left:4px">'+avgRating+'★</span>'):'';
      return '<li class="card'+(isFree?' card-free':'')+(!inStock?' card-out-stock':'')+'" data-mi="'+n+'">'+
        '<div class="card-media">'+(isFree?'<span class="card-badge card-badge-free">Бесплатно</span>':(it.category?('<span class="card-badge">'+esc(it.category)+'</span>'):''))+badgesHtml+img+
          (photo?'':'<svg viewBox="0 0 120 150" preserveAspectRatio="xMidYMid slice" role="img" aria-label="'+esc(it.name)+'"><rect width="120" height="150" fill="#2A2622"/><text x="60" y="80" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="10" fill="#9A948A">SmolRoll</text></svg>')+
        '</div>'+
        '<div class="card-body">'+
          '<span class="card-cat">'+esc(it.category||'Меню')+(it.size?(' · '+esc(it.size)):'')+ratingDisplay+'</span>'+
          '<h3 class="card-title">'+esc(it.name)+'</h3>'+
          (details.length?'<span class="card-meta">'+esc(details.join(' · '))+'</span>':'')+
          '<div class="card-price"><span class="price">'+price+'</span>'+(it.old_price?(' <s class="price-old">'+money2(it.old_price)+'</s>'):'')+'</div>'+
          '<div class="card-actions">'+(inStock?('<button class="btn btn-primary" type="button" data-add-item="'+it.id+'">В корзину</button>'):'<button class="btn btn-secondary" type="button" disabled>Нет в наличии</button>')+'</div>'+
          '</div>'+
          '<div class="card-reviews" style="margin-top:6px">'+
            reviewsHtml+
            '<div style="margin-top:4px">'+addReviewBtn+'</div>'+
            '<div id="review-form-'+it.id+'" style="display:none;margin-top:6px">'+
              '<div style="font-size:.8rem">Оцените (1-5 звёзд):</div>'+
              '<div style="display:flex;gap:4px;margin-bottom:4px">'+
                [1,2,3,4,5].map(function(star){return '<button type="button" class="star-btn" data-rating="'+star+'" style="font-size:1.2rem;background:none;border:none;color:#ccc;cursor:pointer">☆</button>';}).join('')+
              '</div>'+
              '<textarea placeholder="Ваш отзыв" style="width:100%;font-size:.8rem"></textarea>'+
              '<button class="btn btn-primary" type="button" style="margin-top:4px;font-size:.8rem;padding:4px 8px" data-submit-review="'+it.id+'">Отправить</button>'+
            '</div>'+
          '</div>'+
        '</div></li>';
    }).join('');
    ul.__items=items;
  }

  function renderHeroDishes(items){
    var photos=items.filter(function(it){return !!(it.image_url||it.photo||it.photo_local);});
    var selected=[],usedCategories={};
    photos.forEach(function(it){
      if(selected.length<3&&!usedCategories[it.catKey]){selected.push(it);usedCategories[it.catKey]=true;}
    });
    photos.forEach(function(it){if(selected.length<3&&selected.indexOf(it)===-1)selected.push(it);});
    selected.forEach(function(it,index){
      var card=document.querySelector('[data-hero-dish="'+index+'"]'); if(!card)return;
      var img=card.querySelector('img');
      var source=it.image_url||it.photo||it.photo_local;
      img.onload=function(){card.classList.add('is-loaded');};
      img.onerror=function(){card.classList.remove('is-loaded');};
      img.alt=index===0?it.name:'';
      img.src=source;
      if(index===0){
        var name=card.querySelector('.hero-dish-name'),price=card.querySelector('.hero-dish-price');
        if(name)name.textContent=it.name;
        if(price)price.textContent=money2(it.price||0);
      }
    });
  }

  async function loadMenu(){
    var ul=$('#menu-items'); if(!ul) return;
    ul.hidden=false; ul.setAttribute('aria-busy','true'); ul.innerHTML='<li class="menu-loading hint">Загрузка меню…</li>';
    var empty=$('#menu-empty'); if(empty)empty.hidden=true;
    try{
      var res=await fetch('/api/menu',{cache:'no-cache'}); if(!res.ok) throw new Error('HTTP '+res.status);
      var data=await res.json();
      var full=(data||[]).map(function(it){ var c=categorize(it); it.category=c.label; it.catKey=c.key; it.category_note='best-effort'; return it; });
      // Загружаем отзывы
      var allReviews=[];
      try{
        var revRes=await fetch('/api/reviews',{cache:'no-cache'});
        if(revRes.ok) allReviews=await revRes.json();
      }catch(e){}
      var reviewsByItem={};
      allReviews.forEach(function(r){
        if(!reviewsByItem[r.menu_item_id]) reviewsByItem[r.menu_item_id]=[];
        reviewsByItem[r.menu_item_id].push(r);
      });
      var ul=$('#menu-items'); if(ul) ul.__allItems=full;
      ul.__reviews=reviewsByItem;
      renderHeroDishes(full);
      renderMenuItems(full, reviewsByItem);
    }catch(err){
      ul.innerHTML='<li class="menu-error" role="alert"><strong>Не удалось загрузить меню.</strong> Откройте меню в <a href="https://vk.ru/market-218176335" target="_blank" rel="noopener">VK-маркете SmolRoll</a> или позвоните. <button type="button" class="btn btn-secondary" id="menu-retry">Повторить</button></li>';
      ul.hidden=false; if(empty)empty.hidden=true;
      var rb=$('#menu-retry'); if(rb) rb.addEventListener('click',loadMenu);
    }finally{ ul.setAttribute('aria-busy','false'); }
  }

  var menuItemsEl=$('#menu-items');
  if(menuItemsEl){
    menuItemsEl.addEventListener('click',function(e){ var b=e.target.closest('[data-add-item]'); if(!b)return;
      var it=(menuItemsEl.__items||[]).find(function(x){return x.id===parseInt(b.getAttribute('data-add-item'),10);}); if(!it)return;
      addToCart({id:it.id,name:it.name,price:typeof it.price==='number'?it.price:0,free:!!it.is_free,source:it.source||''}); });
  }

  // Акции: добавить связанное блюдо и применить промокод
  document.addEventListener('click',async function(e){
    var btn=e.target.closest('[data-promo-add]'); if(!btn||btn.disabled)return;
    var code=btn.getAttribute('data-promo-add');
    var itemId=parseInt(btn.getAttribute('data-promo-item'),10);
    try{
      if(itemId){
        var all=(menuItemsEl&&menuItemsEl.__allItems)||[];
        var it=all.find(function(x){return x.id===itemId;});
        if(it&&it.in_stock!==0) addToCart({id:it.id,name:it.name,price:typeof it.price==='number'?it.price:0,free:!!it.is_free,source:it.source||''});
      }
      await applyPromo(code);
      showToast('Промокод '+code+' применён');
      if(cartOpenBtn) openCart();
    }catch(err){ showToast(err.message||'Не удалось применить промокод'); }
  });

  // --- ОТЗЫВЫ ---
  var selectedRating=0;
  document.addEventListener('click',function(e){
    // Кнопка "Оставить отзыв" — открыть форму
    var addReviewBtn=e.target.closest('[data-add-review]');
    if(addReviewBtn){
      var itemId=addReviewBtn.getAttribute('data-add-review');
      var form=document.getElementById('review-form-'+itemId);
      if(form){
        form.style.display=form.style.display==='none'?'block':'none';
      }
      return;
    }

    // Звёзды рейтинга
    var star=e.target.closest('.star-btn');
    if(star){
      var container=star.parentElement;
      var rating=parseInt(star.getAttribute('data-rating'),10);
      selectedRating=rating;
      container.querySelectorAll('.star-btn').forEach(function(s){
        s.style.color=parseInt(s.getAttribute('data-rating'),10)<=rating?'var(--accent)':'#ccc';
      });
      return;
    }

    // Отправить отзыв
    var submitBtn=e.target.closest('[data-submit-review]');
    if(submitBtn){
      var itemId=submitBtn.getAttribute('data-submit-review');
      var form=document.getElementById('review-form-'+itemId);
      var textarea=form.querySelector('textarea');
      var rating=selectedRating;
      if(!rating){ alert('Выберите рейтинг (1-5 звёзд)'); return; }
      if(!textarea.value.trim()){ alert('Введите текст отзыва'); return; }
      if(!currentUser){ openAccount(); return; }
      fetch('/api/reviews',{
        method:'POST',
        headers:{'Content-Type':'application/json','credentials':'include'},
        body:JSON.stringify({menu_item_id:parseInt(itemId,10),rating:rating,text:textarea.value.trim()})
      }).then(function(r){ return r.json(); })
      .then(function(res){
        if(res.ok){
          textarea.value='';
          selectedRating=0;
          form.style.display='none';
          form.querySelectorAll('.star-btn').forEach(function(s){s.style.color='#ccc';});
          loadMenu();
        }else{
          alert(res.error||'Ошибка отправки отзыва');
        }
      }).catch(function(e){ alert('Ошибка: '+e.message); });
    }
  });

  /* =====================================================
     CART + ORDERING ON THIS SITE (honest; NO fake checkout; NO payment; NO invented items)
     Order goes to a configurable data-endpoint AND/OR composed for a real SmolRoll channel.
     ===================================================== */
  var CART_KEY='smolroll_cart_v1';
  var onlinePaymentAvailable=false;
  var appliedPromoCode=null;
  var appliedDiscountAmount=0;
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
    if((item.free===true || item.price===0) && cart().length===0){
      showToast('Сначала добавьте что-то в корзину');
      return;
    }
    var c=cart();
    var key=(item.name+'|'+(item.price||'')).toLowerCase();
    var existing=c.filter(function(i){return (i.name+'|'+(i.price||'')).toLowerCase()===key;})[0];
    if(existing){ existing.qty=(existing.qty||1)+1; } else { c.push({id:item.id,name:item.name,price:item.price||0,qty:1,note:item.note||'',source:item.source||'',verify:true}); }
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
      'Тип получения: '+(data.delivery_type||'Доставка')+'\n'+
      'Зона доставки: '+(data.delivery_zone_name||'не выбрана')+'\n'+
      'Адрес: '+(data.address||'—')+'\n'+
      'Квартира: '+(data.apartment||'—')+'\n'+
      'Подъезд: '+(data.entrance||'—')+'\n'+
      'Этаж: '+(data.floor||'—')+'\n'+
      'Домофон: '+(data.intercom||'—')+'\n'+
      'Комментарий к заказу: '+(data.comment||'—')+'\n'+
      'Комментарий курьеру: '+(data.courier_comment||'—')+'\n'+
      'Адрес магазина: ул. Витебская, 27 / ул. Рыленкова, 77Б, Смоленск';
  }

  function renderCart(){
    var body=$('#cart-body'), foot=$('#cart-foot'); if(!body||!foot) return;
    var oldForm=$('#order-form');
    var oldZone=$('#delivery-zone-select');
    var formState=oldForm?{
      name:oldForm.elements.customer_name.value,
      phone:oldForm.elements.customer_phone.value,
      address:oldForm.elements.address.value,
      comment:oldForm.elements.comment.value,
      payment:oldForm.elements.payment_method.value,
      zone:oldZone?oldZone.value:'',
      zoneOptions:oldZone?oldZone.innerHTML:'',
      deliveryType: oldForm.elements['delivery_type'] ? oldForm.elements['delivery_type'].value : 'delivery',
      apartment: oldForm.elements.apartment ? oldForm.elements.apartment.value : '',
      entrance: oldForm.elements.entrance ? oldForm.elements.entrance.value : '',
      floor: oldForm.elements.floor ? oldForm.elements.floor.value : '',
      intercom: oldForm.elements.intercom ? oldForm.elements.intercom.value : '',
      courierComment: oldForm.elements.courier_comment ? oldForm.elements.courier_comment.value : '',
      deliveryTime: oldForm.elements.requested_delivery_at ? oldForm.elements.requested_delivery_at.value : ''
    }:null;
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
    var deliveryPrice=0;
    var zoneSel=document.getElementById('delivery-zone-select');
    if(zoneSel && zoneSel.value){ var opt=zoneSel.options[zoneSel.selectedIndex]; deliveryPrice=parseInt(opt.getAttribute('data-price')||0,10)||0; var freeFrom=parseInt(opt.getAttribute('data-free-from')||0,10)||0; if(freeFrom>0&&cartTotal()>=freeFrom)deliveryPrice=0; }
    var totalBeforeDiscount=cartTotal()+deliveryPrice;
    var finalTotal=Math.max(0,totalBeforeDiscount-appliedDiscountAmount);
    var promoRow=appliedPromoCode?'<div class="cart-summary-row"><span>Промокод '+esc(appliedPromoCode)+'</span><span style="color:var(--accent)">-'+money2(appliedDiscountAmount)+'</span> <button type="button" id="remove-promo" style="background:none;border:none;color:var(--accent-ink);cursor:pointer">✕</button></div>':'';
    foot.innerHTML=
      '<div class="cart-summary">'+
        '<div class="cart-summary-row"><span>Позиций</span><span>'+c.length+'</span></div>'+
        '<div class="cart-summary-row"><span>Товары</span><span>'+money2(cartTotal())+'</span></div>'+
        '<div class="cart-summary-row" id="cart-delivery-row"'+(deliveryPrice?'':' hidden')+'><span>Доставка</span><span id="cart-delivery-price">'+money2(deliveryPrice)+'</span></div>'+
        promoRow+
        '<div class="cart-summary-row cart-summary-total"><span>Итого</span><strong id="cart-grand-total">'+money2(finalTotal)+'</strong></div>'+
        '<div style="margin-top:8px"><label>Промокод <input type="text" id="promo-code-input" placeholder="Введите промокод" style="width:120px;padding:6px;border:1px solid var(--line-strong);border-radius:4px;background:var(--bg)"></label> <button type="button" id="apply-promo" class="btn btn-primary" style="padding:6px 12px;font-size:.85rem">Применить</button></div>'+
        '<p class="hint">После оформления магазин подтвердит заказ и наличие блюд.</p>'+
      '</div>'+
      orderFormHTML(deliveryPrice, finalTotal)+
      '<button class="btn btn-ghost cart-clear" type="button" id="cart-clear">Очистить корзину</button>';
    if(formState){
      var form=$('#order-form'), zone=$('#delivery-zone-select');
      form.elements.customer_name.value=formState.name;
      form.elements.customer_phone.value=formState.phone;
      form.elements.address.value=formState.address;
      form.elements.comment.value=formState.comment;
      form.elements.payment_method.value=formState.payment;
      form.elements.delivery_type.value=formState.deliveryType;
      if(form.elements.apartment) form.elements.apartment.value=formState.apartment;
      if(form.elements.entrance) form.elements.entrance.value=formState.entrance;
      if(form.elements.floor) form.elements.floor.value=formState.floor;
      if(form.elements.intercom) form.elements.intercom.value=formState.intercom;
      if(form.elements.courier_comment) form.elements.courier_comment.value=formState.courierComment;
      if(form.elements.requested_delivery_at) form.elements.requested_delivery_at.value=formState.deliveryTime;
      if(zone&&formState.zoneOptions){zone.innerHTML=formState.zoneOptions;zone.value=formState.zone;}
      updateDeliverySummary();
    }
  }

  function orderFormHTML(deliveryPrice, finalTotal){
    deliveryPrice=deliveryPrice||0;
    finalTotal=finalTotal||0;
    var now=new Date();
    var pad=function(n){return String(n).padStart(2,'0');};
    var minDate=now.getFullYear()+'-'+pad(now.getMonth()+1)+'-'+pad(now.getDate());
    return '<form class="order-form" id="order-form" data-endpoint="/api/orders">'+
      '<h3>Оформить заказ</h3>'+
      '<fieldset class="order-step order-step-1" id="order-step-contacts">'+
        '<legend>Шаг 1 из 4 · Контакты</legend>'+
        '<label>Ваше имя <input name="customer_name" type="text" autocomplete="name" required placeholder="Как к вам обращаться"></label>'+
        '<label>Телефон <input name="customer_phone" type="tel" autocomplete="tel" required placeholder="+7 (___) ___-__-__"></label>'+
      '</fieldset>'+
      '<fieldset class="order-step order-step-2" id="order-step-delivery" style="display:none">'+
        '<legend>Шаг 2 из 4 · Доставка</legend>'+
        '<label>Способ получения <select name="delivery_type" id="delivery-type-select" required>'+
          '<option value="delivery">Доставка курьером</option>'+
          '<option value="pickup">Самовывоз</option>'+
        '</select></label>'+
        '<label>Зона доставки <select name="delivery_zone" id="delivery-zone-select" required><option value="">Выберите зону…</option></select></label>'+
        '<label>Адрес доставки <input name="address" type="text" autocomplete="street-address" required placeholder="Город, улица, дом, квартира"></label>'+
        '<div class="address-details" id="address-details" style="margin-top:8px;padding:8px;border:1px solid var(--line-strong);border-radius:8px;background:var(--bg-alt);display:none">'+
          '<label>Квартира <input name="apartment" type="text" placeholder="Напр. 5"></label>'+
          '<label>Подъезд <input name="entrance" type="text" placeholder="Напр. 2"></label>'+
          '<label>Этаж <input name="floor" type="text" placeholder="Напр. 3"></label>'+
          '<label>Домофон <input name="intercom" type="text" placeholder="Напр. 101"></label>'+
        '</div>'+
        '<label>Дата и время получения <input name="requested_delivery_at" type="datetime-local" min="'+minDate+'T11:00" required></label>'+
      '</fieldset>'+
      '<fieldset class="order-step order-step-3" id="order-step-payment" style="display:none">'+
        '<legend>Шаг 3 из 4 · Оплата</legend>'+
        '<label>Способ оплаты <select name="payment_method" required>'+
          '<option value="cash">Наличными / картой при получении</option>'+
          (onlinePaymentAvailable?'<option value="online">Онлайн (карта / СБП)</option>':'')+
        '</select></label>'+
        '<p class="hint">При онлайн-оплате вы будете перенасены на защищённую страницу ЮKassa.</p>'+
      '</fieldset>'+
      '<fieldset class="order-step order-step-4" id="order-step-comment" style="display:none">'+
        '<legend>Шаг 4 из 4 · Подтверждение</legend>'+
        '<label>Комментарий к заказу <textarea name="comment" rows="3" placeholder="Удобное время, подъезд, пожелания…"></textarea></label>'+
        '<label>Комментарий курьеру <textarea name="courier_comment" rows="2" placeholder="Код домофона, этаж, особенности проезда…"></textarea></label>'+
        '<div class="order-summary-preview" style="margin-top:8px;padding:8px;border:1px solid var(--line-strong);border-radius:8px;background:var(--bg-alt)">'+
          '<div><strong>Позиций:</strong> <span id="preview-count">'+cart().length+'</span></div>'+
          '<div><strong>Товары:</strong> <span id="preview-items">'+money2(cartTotal())+'</span></div>'+
          '<div id="preview-delivery"><strong>Доставка:</strong> <span>'+money2(deliveryPrice||0)+'</span></div>'+
          '<div id="preview-total"><strong>Итого:</strong> <span>'+money2(finalTotal)+'</span></div>'+
        '</div>'+
      '</fieldset>'+
      '<div id="order-nav" style="margin-top:12px;display:flex;gap:8px;justify-content:space-between">'+
        '<button type="button" id="order-prev" class="btn btn-secondary" style="display:none">Назад</button>'+
        '<button type="button" id="order-next" class="btn btn-primary">Далее</button>'+
        '<button type="submit" id="order-submit" class="btn btn-primary" style="display:none">Оформить заказ</button>'+
        '<button type="button" id="order-copy" class="btn btn-secondary">Скопировать заказ</button>'+
      '</div>'+
      '<p class="order-status" id="order-status" role="status" aria-live="polite" hidden></p>'+
      '<p class="hint">Заказ поступит в админ-панель магазина.</p>'+
      '</form>';
  }

  function copyText(text,btn){ var done=function(){if(btn){var o=btn.textContent;btn.textContent='Скопировано ✓';setTimeout(function(){btn.textContent=o;},1500);}};
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done).catch(function(){done();});} else done(); }

  function selectedDeliveryPrice(){
    var sel=$('#delivery-zone-select'); if(!sel||!sel.value)return 0;
    var opt=sel.options[sel.selectedIndex];
    var price=parseInt(opt.getAttribute('data-price')||0,10)||0;
    var freeFrom=parseInt(opt.getAttribute('data-free-from')||0,10)||0;
    return freeFrom>0&&cartTotal()>=freeFrom?0:price;
  }

  function updateDeliverySummary(){
    var price=selectedDeliveryPrice();
    var row=$('#cart-delivery-row'), priceEl=$('#cart-delivery-price'), total=$('#cart-grand-total');
    if(row)row.hidden=!price;
    if(priceEl)priceEl.textContent=money2(price);
    var totalBeforeDiscount=cartTotal()+price;
    var finalTotal=Math.max(0,totalBeforeDiscount-appliedDiscountAmount);
    if(total)total.textContent=money2(finalTotal);
  }

  document.addEventListener('change',function(e){
    if(e.target.id==='delivery-zone-select') updateDeliverySummary();
  });

  document.addEventListener('click',async function(e){
    var btn=e.target.closest('#apply-promo'); if(btn){
      var input=document.getElementById('promo-code-input'); if(!input||!input.value)return;
      var status=document.querySelector('#order-status');
      var s=function(kind,html){ if(status){status.hidden=false;status.className='order-status '+kind;status.innerHTML=html;} };
      try{
        await applyPromo(input.value);
        s('ok','Промокод применен: -'+money2(appliedDiscountAmount));
      }catch(err){ s('err',err.message||'Ошибка промокода'); }
      return;
    }
    var btn2=e.target.closest('#remove-promo'); if(btn2){
      clearPromo();
      return;
    }
  });

  async function loadDeliveryZones(){
    var sel=$('#delivery-zone-select'); if(!sel) return;
    try{
      var res=await fetch('/api/delivery-zones');
      var zones=await res.json();
      sel.innerHTML='<option value="">Выберите зону…</option>'+zones.map(function(z){
        return '<option value="'+z.id+'" data-price="'+z.price+'" data-free-from="'+(z.free_from||0)+'">'+esc(z.name)+(z.price?' (+'+money(z.price)+')':'')+(z.free_from?' · бесплатно от '+money(z.free_from):'')+'</option>';
      }).join('');
    }catch(e){ console.error('Failed to load delivery zones',e); }
  }

  async function applyPromo(code){
    var res=await fetch('/api/orders/promo-code/check?code='+encodeURIComponent(code));
    if(!res.ok){ var err=await res.json().catch(()=>({})); throw new Error(err.error||'Промокод недействителен'); }
    var data=await res.json();
    var itemsTotal=cartTotal();
    var discountAmount=0;
    if(data.discount_type==='percent'){
      discountAmount=Math.floor(itemsTotal*data.discount_value/100);
      if(data.max_discount!==null && discountAmount>data.max_discount) discountAmount=data.max_discount;
    } else {
      discountAmount=data.discount_value;
    }
    if(discountAmount>itemsTotal) discountAmount=itemsTotal;
    appliedPromoCode=data.code;
    appliedDiscountAmount=discountAmount;
    renderCart();
    return data;
  }

  function clearPromo(){
    appliedPromoCode=null;
    appliedDiscountAmount=0;
    renderCart();
    var input=document.getElementById('promo-code-input'); if(input)input.value='';
  }

  async function loadPaymentStatus(){
    try{
      var res=await fetch('/api/payments/status',{cache:'no-cache'});
      if(!res.ok) throw new Error('HTTP '+res.status);
      var status=await res.json();
      onlinePaymentAvailable=!!status.available;
      var method=document.querySelector('#order-form [name=payment_method]');
      if(method){
        var online=method.querySelector('option[value=online]');
        if(onlinePaymentAvailable&&!online)method.add(new Option('Онлайн (карта / СБП)','online'));
        if(!onlinePaymentAvailable&&online){online.remove();method.value='cash';}
      }
    }catch(e){ onlinePaymentAvailable=false; }
  }

  function openCart(){ if(!cartDrawer)return; renderCart(); cartDrawer.hidden=false; if(cartOverlay)cartOverlay.hidden=false; document.body.style.overflow='hidden'; var c=cartCloseBtn; if(c)c.focus(); loadDeliveryZones(); loadPaymentStatus(); }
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
      if(!form.reportValidity()) return;
      if(!currentUser){
        s('info','Чтобы оформить заказ, войдите или зарегистрируйтесь.');
        openAccount();
        return;
      }
      var zoneSel=form.querySelector('#delivery-zone-select');
      var zoneName=zoneSel && zoneSel.selectedIndex>0 ? zoneSel.options[zoneSel.selectedIndex].textContent : '';
      var deliveryType=q('delivery_type').value;
      var orderItems=cart().map(function(i){ return { menu_item_id:i.id,quantity:i.qty||1 }; });
      if(orderItems.some(function(i){return !i.menu_item_id;})){
        s('err','Удалите старые позиции и добавьте их снова из меню.');
        return;
      }
      var btn=form.querySelector('[type=submit]'); if(btn)btn.disabled=true;
      var paymentMethod=form.querySelector('[name=payment_method]');
      var orderPayload={
        customer_name:q('customer_name').value.trim(),
        customer_phone:q('customer_phone').value.trim(),
        delivery_address:q('address').value.trim(),
        delivery_zone_id:zoneSel && zoneSel.value ? parseInt(zoneSel.value,10) : null,
        delivery_type: deliveryType,
        apartment: q('apartment') ? q('apartment').value.trim() : '',
        entrance: q('entrance') ? q('entrance').value.trim() : '',
        floor: q('floor') ? q('floor').value.trim() : '',
        intercom: q('intercom') ? q('intercom').value.trim() : '',
        courier_comment: q('courier_comment') ? q('courier_comment').value.trim() : '',
        requested_delivery_at: q('requested_delivery_at') ? q('requested_delivery_at').value : null,
        comment: q('comment').value.trim(),
        delivery_zone_name: zoneName,
        items: orderItems,
        payment_method: paymentMethod ? paymentMethod.value : 'cash',
        promo_code: appliedPromoCode || ''
      };
      s('info','Отправляем заказ…');
      fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(orderPayload)})
        .then(function(res){ return res.json(); })
        .then(function(result){
          if(result.ok){
            if(result.payment_url){
              s('ok','<strong>Заказ '+esc(result.order_number)+' создан.</strong> Переходим к оплате…');
              window.location.assign(result.payment_url);
              return;
            }
            var message='<strong>Заказ принят!</strong> Номер: '+esc(result.order_number)+'. Магазин свяжется с вами для подтверждения. <a href="track.html?order='+encodeURIComponent(result.order_number)+'" target="_blank" rel="noopener">Отследить заказ →</a>';
            if(result.estimated_min_minutes) message+='<br>Ориентировочное время: '+result.estimated_min_minutes+'–'+result.estimated_max_minutes+' мин.';
            if(result.discount_amount && result.discount_amount>0) message+=' Скидка по промокоду '+esc(result.promo_code)+': -'+money2(result.discount_amount)+'.';
            if(result.payment_error) message+=' '+esc(result.payment_error);
            s(result.payment_error?'err':'ok',message);
            if(result.payment_error) alert(result.payment_error);
            clearCart();
          } else {
            s('err',esc(result.error||'Ошибка отправки'));
          }
        })
        .catch(function(){ s('err','Не удалось отправить. Проверьте соединение или позвоните в магазин.'); })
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

  // Пошаговое оформление заказа
  (function(){
    var currentStep=1;
    var steps=['contacts','delivery','payment','comment'];
    function showStep(n){
      if(n<1||n>4)return;
      currentStep=n;
      steps.forEach(function(s,idx){
        var el=document.getElementById('order-step-'+s);
        var btnPrev=document.getElementById('order-prev');
        var btnNext=document.getElementById('order-next');
        var btnSubmit=document.getElementById('order-submit');
        if(el) el.style.display=(idx+1===n)?'block':'none';
        if(btnPrev) btnPrev.style.display=(n===1)?'none':'block';
        if(btnNext) btnNext.style.display=(n===4)?'none':'block';
        if(btnSubmit) btnSubmit.style.display=(n===4)?'block':'none';
      });
      updatePreview();
    }
    function updatePreview(){
      var countEl=document.getElementById('preview-count');
      var itemsEl=document.getElementById('preview-items');
      var delEl=document.getElementById('preview-delivery');
      var totalEl=document.getElementById('preview-total');
      if(countEl)countEl.textContent=cart().length;
      if(itemsEl)itemsEl.textContent=money2(cartTotal());
      var zoneSel=document.getElementById('delivery-zone-select');
      var price=0;
      if(zoneSel&&zoneSel.value){var opt=zoneSel.options[zoneSel.selectedIndex]; price=parseInt(opt.getAttribute('data-price')||0,10)||0; var ff=parseInt(opt.getAttribute('data-free-from')||0,10)||0; if(ff>0&&cartTotal()>=ff)price=0;}
      if(delEl)delEl.innerHTML='<strong>Доставка:</strong> <span>'+money2(price||0)+'</span>';
      var finalTotal=Math.max(0,cartTotal()+price-appliedDiscountAmount);
      if(totalEl)totalEl.innerHTML='<strong>Итого:</strong> <span>'+money2(finalTotal)+'</span>';
    }
    // Делегирование событий на кнопки навигации (форма перерисовывается через innerHTML,
    // поэтому навешивание напрямую на элементы не работает после ререндера)
    if(cartDrawer){
      cartDrawer.addEventListener('click',function(e){
        var next=e.target.closest('#order-next');
        if(next){
          var form=document.getElementById('order-form');
          if(!form)return;
          var activeEl=document.getElementById('order-step-'+steps[currentStep-1]);
          if(activeEl){
            var required=activeEl.querySelectorAll('[required]');
            var valid=true;
            required.forEach(function(inp){ if(!inp.value||!inp.value.trim())valid=false; });
            if(!valid){ form.reportValidity(); return; }
          }
          showStep(currentStep+1);
          return;
        }
        var prev=e.target.closest('#order-prev');
        if(prev){ showStep(currentStep-1); return; }
      });
    }
    // Тип получения: показывать детали адреса только для доставки
    // делегируем change на доставку через корзину тоже
    if(cartDrawer){
      cartDrawer.addEventListener('change',function(e){
        if(e.target.id==='delivery-type-select'){
          var isDelivery=e.target.value==='delivery';
          var addressDetails=document.getElementById('address-details');
          var zoneInp=document.getElementById('delivery-zone-select');
          var addrInp=document.querySelector('input[name="address"]');
          if(addressDetails)addressDetails.style.display=isDelivery?'block':'none';
          if(zoneInp)zoneInp.required=isDelivery;
          if(addrInp)addrInp.required=isDelivery;
          updatePreview();
        }
        if(e.target.id==='delivery-zone-select') updateDeliverySummary();
      });
    }
    var origRenderCart=renderCart;
    renderCart=function(){
      origRenderCart();
      updatePreview();
      var deliveryTypeSel=document.getElementById('delivery-type-select');
      var addressDetails=document.getElementById('address-details');
      if(deliveryTypeSel&&addressDetails){
        var isDelivery=deliveryTypeSel.value==='delivery';
        addressDetails.style.display=isDelivery?'block':'none';
        var zoneInp=document.getElementById('delivery-zone-select');
        var addrInp=document.querySelector('input[name="address"]');
        if(zoneInp)zoneInp.required=isDelivery;
        if(addrInp)addrInp.required=isDelivery;
      }
    };
    // Показать первый шаг при открытии корзины с позициями
    var origOpenCart=openCart;
    openCart=function(){
      origOpenCart();
      if(cart().length) showStep(1);
    };
  })();

  async function showPaymentReturn(){
    var params=new URLSearchParams(window.location.search);
    var orderNumber=params.get('order');
    if(params.get('payment')!=='return'||!orderNumber) return;
    try{
      var res=await fetch('/api/payments/order/'+encodeURIComponent(orderNumber),{cache:'no-cache'});
      var result=await res.json();
      if(result.payment_status==='paid') showToast('Оплата заказа '+orderNumber+' подтверждена');
      else if(result.payment_status==='failed') showToast('Оплата не прошла. Свяжитесь с магазином');
      else showToast('Платёж заказа '+orderNumber+' обрабатывается');
    }catch(e){showToast('Заказ '+orderNumber+': статус оплаты пока недоступен');}
    params.delete('payment'); params.delete('order');
    var query=params.toString();
    history.replaceState(null,'',location.pathname+(query?'?'+query:'')+location.hash);
  }

  updateCartCount(); renderCart(); showPaymentReturn();
  if($('#menu-items')) loadMenu();
  // free-item cards
  document.addEventListener('click',function(e){ var fb=e.target.closest('[data-add-free]'); if(fb) addToCart({id:((menuItemsEl&&menuItemsEl.__allItems||[]).find(function(x){return x.name===fb.getAttribute('data-add-free');})||{}).id,name:fb.getAttribute('data-add-free'),price:0,free:true,note:'',source:'VK'}); });

  /* =====================================================
     ACCOUNTS — реальная аутентификация через бэкенд.
     Телефон — логин, пароль задаёт пользователь, сессия в cookie.
     ===================================================== */
  var accOpenBtn=$('#account-open'), accCloseBtn=$('#account-close'), accOverlay=$('#account-overlay'), accDrawer=$('#account-drawer');
  var currentUser=null;

  async function apiAuth(path, opts={}){
    const res=await fetch('/auth'+path, {
      ...opts,
      headers:{ 'Content-Type':'application/json', ...(opts.headers||{}) },
      credentials:'include'
    });
    const body=await res.json().catch(()=>({}));
    if(!res.ok) throw new Error(body.error||res.statusText);
    return body;
  }

  async function loadMe(){
    try{
      const res=await fetch('/auth/me',{ credentials:'include', headers:{'Content-Type':'application/json'} });
      if(res.status===401){ currentUser=null; renderAccount(); return; }
      const data=await res.json();
      currentUser=data.user;
      renderAccount();
    }catch(e){
      currentUser=null;
      renderAccount();
    }
  }

  async function loadMyOrders(){
    try{
      const res=await fetch('/api/orders/my',{ credentials:'include', headers:{'Content-Type':'application/json'} });
      if(!res.ok) return [];
      return await res.json();
    }catch(e){ return []; }
  }

  async function loadAddresses(){
    try{
      const res=await fetch('/api/addresses',{ credentials:'include', headers:{'Content-Type':'application/json'} });
      if(!res.ok) return [];
      return await res.json();
    }catch(e){ return []; }
  }

  async function saveAddress(data){
    const id=data.id;
    const res=id
      ? await fetch('/api/addresses/'+id,{ method:'PUT', headers:{'Content-Type':'application/json','credentials':'include'}, body:JSON.stringify(data) })
      : await fetch('/api/addresses',{ method:'POST', headers:{'Content-Type':'application/json','credentials':'include'}, body:JSON.stringify(data) });
    if(!res.ok) throw new Error((await res.json()).error||'Ошибка сохранения адреса');
    return await res.json();
  }

  async function deleteAddress(id){
    const res=await fetch('/api/addresses/'+id,{ method:'DELETE', credentials:'include' });
    if(!res.ok) throw new Error('Не удалось удалить');
  }

  function money2(n){ return new Intl.NumberFormat('ru-RU').format(n||0)+' ₽'; }

  function renderAccount(){
    var body=$('#account-body'); if(!body) return;
    if(currentUser){
      body.innerHTML=
        '<div class="account-user"><div><strong>'+esc(currentUser.name||'Без имени')+'</strong><div class="hint">'+esc(currentUser.phone||'')+'</div></div></div>'+
        '<p class="hint">Вы вошли под своим номером телефона.</p>'+
        '<button class="btn btn-secondary" type="button" id="account-my-orders">Мои заказы</button>'+
        '<button class="btn btn-secondary" type="button" id="account-my-addresses">Мои адреса</button>'+
        '<button class="btn btn-secondary" type="button" id="account-logout" style="margin-top:6px">Выйти</button>'+
        '<div id="account-list" style="margin-top:12px"></div>';
      var out=$('#account-logout'); if(out) out.addEventListener('click',async()=>{
        try{ await apiAuth('/logout'); }catch(e){}
        currentUser=null;
        renderAccount();
      });
      var ma=$('#account-my-addresses'); if(ma){
        ma.addEventListener('click',async function(){
          var list=$('#account-list');
          if(list.innerHTML){ list.innerHTML=''; ma.textContent='Мои адреса'; return; }
          ma.textContent='Загружаем…';
          var addrs=await loadAddresses();
          ma.textContent='Мои адреса';
          if(!addrs||!addrs.length){
            list.innerHTML='<p class="hint">Адресов пока нет.</p>'+
              '<form id="addr-form" style="margin-top:10px">'+
              '<label>Название адреса <input name="addr_name" type="text" required placeholder="Например: Дом"></label>'+
              '<label>Адрес <input name="addr_address" type="text" required placeholder="ул. Пушкина, дом 10, кв. 5"></label>'+
              '<label><input type="checkbox" name="addr_default"> Основной адрес</label>'+
              '<button class="btn btn-primary" type="submit" style="margin-top:8px">Добавить адрес</button>'+
              '</form>';
            list.querySelector('#addr-form').addEventListener('submit',async function(e){
              e.preventDefault();
              var f=e.target;
              var data={name:f.addr_name.value,address:f.addr_address.value,is_default:!!f.addr_default.checked};
              try{
                await saveAddress(data);
                ma.click();
              }catch(err){ alert(err.message||'Ошибка добавления адреса'); }
            });
            return;
          }
          list.innerHTML='';
          addrs.forEach(function(a){
            list.innerHTML+=
              '<div class="order-card" style="border:1px solid var(--line);border-radius:var(--r);padding:10px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center">'+
              '<div>'+
                '<div style="font-weight:700">'+esc(a.name||'Адрес')+'</div>'+
                '<div style="font-size:.85rem;color:var(--ink-faint)">'+esc(a.address)+'</div>'+
                (a.is_default?'<div style="color:var(--accent);font-size:.75rem">Основной</div>':'')+
              '</div>'+
              '<div style="display:flex;gap:6px">'+
                '<button class="btn btn-secondary" type="button" style="font-size:.75rem;padding:4px 8px" onclick="editAddress('+a.id+',\''+esc(a.name||'')+'\',\''+esc(a.address||'')+'\','+a.is_default+')">Редактировать</button>'+
                '<button class="btn btn-del" type="button" style="font-size:.75rem;padding:4px 8px" onclick="delAddress('+a.id+')">Удалить</button>'+
              '</div>'+
              '</div>';
          });
          list.innerHTML+=
            '<form id="addr-form" style="margin-top:14px">'+
            '<label>Название адреса <input name="addr_name" type="text" required placeholder="Например: Дом"></label>'+
            '<label>Адрес <input name="addr_address" type="text" required placeholder="ул. Пушкина, дом 10, кв. 5"></label>'+
            '<label><input type="checkbox" name="addr_default"> Основной адрес</label>'+
            '<button class="btn btn-primary" type="submit" style="margin-top:8px">Добавить адрес</button>'+
            '</form>';
          list.querySelector('#addr-form').addEventListener('submit',async function(e){
            e.preventDefault();
            var f=e.target;
            var data={name:f.addr_name.value,address:f.addr_address.value,is_default:!!f.addr_default.checked};
            try{
              await saveAddress(data);
              ma.click();
            }catch(err){ alert(err.message||'Ошибка добавления адреса'); }
          });
        });
      }

      window.editAddress=function(id,name,address,is_default){
        var n=prompt('Название адреса',name||'');
        if(n===null) return;
        var a=prompt('Адрес',address||'');
        if(a===null) return;
        var def=confirm('Сделать основным адресом?'+(is_default?' (сейчас основной)':''));
        saveAddress({id:id,name:n,address:a,is_default:def?1:0}).then(function(){
          ma.click();
        }).catch(function(err){ alert(err.message||'Ошибка сохранения'); });
      };

      window.delAddress=function(id){
        if(!confirm('Удалить адрес?')) return;
        deleteAddress(id).then(function(){
          ma.click();
        }).catch(function(err){ alert(err.message||'Ошибка удаления'); });
      };

      var mo=$('#account-my-orders'); if(mo){
        mo.addEventListener('click',async function(){
          var list=$('#account-list');
          if(list.innerHTML){ list.innerHTML=''; mo.textContent='Мои заказы'; return; }
          mo.textContent='Загружаем…';
          var orders=await loadMyOrders();
          mo.textContent='Мои заказы';
          if(!orders||!orders.length){ list.innerHTML='<p class="hint">Заказов пока нет.</p>'; return; }
          list.innerHTML=orders.map(function(o){
            var itemsText=o.items?o.items.map(function(i){return i.name_snapshot+' ×'+i.quantity;}).join(', '):'';
            var statusText={'new':'Новый','confirmed':'Подтверждён','preparing':'Готовится','delivering':'Доставляется','completed':'Доставлен','cancelled':'Отменён'}[o.status]||o.status;
            var repeatBtn=o.status!=='cancelled' && o.status!=='completed' ? '<button type="button" class="btn btn-primary" style="margin-top:8px;padding:6px 12px;font-size:.85rem" data-repeat="'+o.id+'">Повторить заказ</button>' : '';
            return '<div class="order-card" style="border:1px solid var(--line);border-radius:var(--r);padding:10px;margin-bottom:8px">'+
              '<div style="display:flex;justify-content:space-between"><strong>#'+esc(o.order_number)+'</strong><span class="tag-verify">'+esc(statusText)+'</span></div>'+
              '<div style="font-size:.85rem;color:var(--ink-faint)">'+esc(itemsText)+'</div>'+
              '<div style="font-weight:700;margin-top:4px">'+money2(o.total_amount)+'</div>'+
              repeatBtn+
            '</div>';
          }).join('');
          list.addEventListener('click',function(e){
            var btn=e.target.closest('[data-repeat]'); if(btn){
              var orderId=btn.getAttribute('data-repeat');
              fetch('/api/orders/repeat/'+orderId,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include'})
                .then(function(r){ return r.json(); })
                .then(function(result){
                  if(result.ok){
                    if(result.payment_url){
                      showToast('Заказ создан. Переход к оплате…');
                      window.location.assign(result.payment_url);
                    } else {
                      showToast('Заказ '+result.order_number+' создан!');
                      clearCart();
                    }
                  } else {
                    showToast(result.error||'Ошибка повторного заказа');
                  }
                })
                .catch(function(){ showToast('Не удалось повторить заказ'); });
            }
          });
        });
      }
      return;
    }
    body.innerHTML=
      '<p class="hint">Регистрация и вход по номеру телефона.</p>'+
      '<form class="order-form" id="account-form" novalidate>'+
        '<label>Имя <input name="name" type="text" autocomplete="name" minlength="2" required></label>'+
        '<label>Телефон * <input name="phone" type="tel" required autocomplete="tel" placeholder="+7 …"></label>'+
        '<label>Пароль * <input name="password" type="password" required minlength="6"></label>'+
        '<label class="check-row"><input type="checkbox" name="consent" required> Согласен(а) на обработку данных для регистрации (<a href="privacy.html" target="_blank" rel="noopener">политика ПДн</a>, <a href="offer.html" target="_blank" rel="noopener">оферта</a>). <span class="req" aria-hidden="true">*</span></label>'+
        '<p class="order-status" id="account-status" role="status" aria-live="polite" hidden></p>'+
        '<button class="btn btn-primary" type="submit" id="account-submit">Зарегистрироваться / войти</button>'+
      '</form>';
  }

  function openAccount(){ if(!accDrawer)return; renderAccount(); accDrawer.hidden=false; if(accOverlay)accOverlay.hidden=false; document.body.style.overflow='hidden'; if(accCloseBtn)accCloseBtn.focus(); }
  function closeAccount(){ if(!accDrawer)return; accDrawer.hidden=true; if(accOverlay)accOverlay.hidden=true; document.body.style.overflow=''; if(accOpenBtn)accOpenBtn.focus(); }

  if(accOpenBtn) accOpenBtn.addEventListener('click',openAccount);
  if(accCloseBtn) accCloseBtn.addEventListener('click',closeAccount);
  if(accOverlay) accOverlay.addEventListener('click',closeAccount);
  document.addEventListener('keydown',function(e){ if(e.key==='Escape'&&accDrawer&&!accDrawer.hidden) closeAccount(); });

  if(accDrawer){
    accDrawer.addEventListener('submit',async function(e){
      var form=e.target; if(!form||form.id!=='account-form') return; e.preventDefault();
      var status=form.querySelector('#account-status');
      var s=function(kind,html){ if(status){status.hidden=false;status.className='order-status '+kind;status.innerHTML=html;} };
      var name=((form.querySelector('[name=name]')||{}).value||'').trim();
      var phoneEl=form.querySelector('[name=phone]'); var phone=((phoneEl&&phoneEl.value)||'').trim();
      var passwordEl=form.querySelector('[name=password]'); var password=(passwordEl&&passwordEl.value)||'';
      var consent=form.querySelector('[name=consent]');
      if(!name){ s('err','Укажите имя.'); return; }
      if(phone.replace(/\D/g,'').length<10){ s('err','Введите корректный телефон.'); if(phoneEl)phoneEl.focus(); return; }
      if(password.length<6){ s('err','Пароль минимум 6 символов.'); if(passwordEl)passwordEl.focus(); return; }
      if(!consent||!consent.checked){ s('err','Нужно согласие на обработку данных.'); return; }
      try{
        const data=await apiAuth('/register',{ method:'POST', body:JSON.stringify({ phone:phone, name:name, password:password }) });
        currentUser=data.user;
        s('ok','Добро пожаловать, '+esc(currentUser.name)+'.');
        closeAccount();
        renderAccount();
      }catch(err){
        if(err.message.includes('уже зарегистрирован')){
          try{
            const data=await apiAuth('/login',{ method:'POST', body:JSON.stringify({ phone:phone, password:password }) });
            currentUser=data.user;
            s('ok','Вход выполнен, '+esc(currentUser.name)+'.');
            closeAccount();
            renderAccount();
          }catch(e2){ s('err',e2.message||'Не удалось войти.'); }
        } else {
          s('err',err.message||'Ошибка регистрации.');
        }
      }
    });
  }

  loadMe();

  /* ---------- real menu search + found count + scroll progress + cart feedback ---------- */
  /* categorized by source VK market sections; best-effort mapping */
  function categorize(it){
    if(it.free===true || it.price===0) return {key:'free',label:'Бесплатно'};
    if(it.category_slug){
      // Если категория из БД — используем её как ключ
      return {key:it.category_slug,label:it.category_slug};
    }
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

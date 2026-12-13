(function () {
  "use strict";

  const FIREBASE_DB_URL = "https://am-bashandy-default-rtdb.europe-west1.firebasedatabase.app";
  const PATHS = ["menu", "orders", "reservations", "tables"];
  const CATEGORIES = [
    "قهوة ومشروبات ساخنة",
    "مشروبات باردة وموهيتو",
    "وجبات وساندوتشات",
    "حلويات"
  ];
  const SEED_MENU = [
    { id: "espresso", name: "إسبريسو", description: "جرعة قهوة مركزة بطبقة كريما غنية.", category: CATEGORIES[0], price: 45, emoji: "☕", available: true },
    { id: "flat-white", name: "فلات وايت", description: "إسبريسو مزدوج مع حليب مخملي.", category: CATEGORIES[0], price: 65, emoji: "☕", available: true },
    { id: "cappuccino", name: "كابتشينو", description: "قهوة متوازنة برغوة حليب ناعمة.", category: CATEGORIES[0], price: 60, emoji: "☕", available: true },
    { id: "iced-spanish", name: "آيس سبانش لاتيه", description: "إسبريسو بارد مع حليب ولمسة حلوة.", category: CATEGORIES[1], price: 85, emoji: "🧋", available: true },
    { id: "passion-mojito", name: "موهيتو باشن فروت", description: "باشن فروت منعش مع النعناع والليمون.", category: CATEGORIES[1], price: 75, emoji: "🍹", available: true },
    { id: "mango-smoothie", name: "سموزي مانجو", description: "مانجو طبيعية متلجة ومنعشة.", category: CATEGORIES[1], price: 70, emoji: "🥭", available: true },
    { id: "tagroba-burger", name: "برجر التجربة", description: "برجر مشوي، جبنة شيدر وصوص البيت.", category: CATEGORIES[2], price: 165, emoji: "🍔", available: true },
    { id: "alfredo-pasta", name: "باستا ألفريدو", description: "باستا بصوص كريمي وفطر طازج.", category: CATEGORIES[2], price: 145, emoji: "🍝", available: true },
    { id: "margherita-pizza", name: "بيتزا مارجريتا", description: "موزاريلا، طماطم وريحان على عجينة طازة.", category: CATEGORIES[2], price: 155, emoji: "🍕", available: true },
    { id: "nutella-waffle", name: "وافل نوتيلا", description: "وافل مقرمش بصوص شوكولاتة وبندق.", category: CATEGORIES[3], price: 95, emoji: "🧇", available: true },
    { id: "molten-cake", name: "مولتن كيك", description: "كيك شوكولاتة دافئ بقلب سايح.", category: CATEGORIES[3], price: 110, emoji: "🍰", available: true },
    { id: "cheesecake", name: "تشيز كيك", description: "تشيز كيك كريمي بقاعدة بسكويت.", category: CATEGORIES[3], price: 100, emoji: "🍰", available: true }
  ];
  const ZONES = ["صالة داخلية", "أوت دور", "منطقة هادئة"];
  const SEED_TABLES = Array.from({ length: 10 }, function (_, index) {
    const n = index + 1;
    return { id: "T" + n, name: "T" + n, seats: n % 3 === 0 ? 6 : (n % 2 === 0 ? 4 : 2), zone: ZONES[index % ZONES.length], status: "available" };
  });
  const STATUS_LABELS = { new: "جديد", preparing: "جاري التحضير", ready: "جاهز / في الطريق", delivered: "تم التسليم", canceled: "ملغي" };
  const RES_STATUS_LABELS = { pending: "قيد المراجعة", confirmed: "تم تأكيد الحجز", arrived: "تم الوصول", declined: "اعتذار لعدم التوافر" };
  const store = { menu: [], orders: [], reservations: [], tables: [] };
  const listeners = {};
  let database = null;
  let connected = false;
  let toastTimer = null;

  function localKey(path) { return "et_" + path; }
  function readLocal(path) {
    try {
      const value = JSON.parse(localStorage.getItem(localKey(path)) || "null");
      return Array.isArray(value) ? value : null;
    } catch (error) {
      console.warn("Could not read local " + path + " cache.", error);
      return null;
    }
  }
  function writeLocal(path, value) {
    try {
      localStorage.setItem(localKey(path), JSON.stringify(value));
    } catch (error) {
      console.warn("Could not save local " + path + " cache.", error);
      showToast("تعذر حفظ البيانات على هذا الجهاز.");
    }
  }
  function notify(path) {
    (listeners[path] || []).forEach(function (callback) { callback(store[path]); });
    window.dispatchEvent(new CustomEvent("et:data:" + path, { detail: store[path] }));
  }
  function normalizeRecords(value) {
    if (Array.isArray(value)) return value.filter(Boolean);
    if (value && typeof value === "object") {
      return Object.keys(value).map(function (key) {
        const record = value[key];
        return record && typeof record === "object" ? Object.assign({ id: key }, record) : null;
      }).filter(Boolean);
    }
    return [];
  }
  function setStore(path, value, persist) {
    store[path] = normalizeRecords(value);
    if (persist) writeLocal(path, store[path]);
    notify(path);
  }
  function subscribe(path, callback) {
    if (!listeners[path]) listeners[path] = [];
    listeners[path].push(callback);
    callback(store[path]);
    return function () {
      listeners[path] = listeners[path].filter(function (fn) { return fn !== callback; });
    };
  }
  function setConnection(isConnected) {
    const wasConnected = connected;
    connected = !!isConnected;
    const element = document.getElementById("connection-status");
    if (element) {
      element.classList.toggle("online", connected);
      element.classList.toggle("offline", !connected);
      element.textContent = connected ? "🟢 متصل سحابياً" : "⚪ وضع محلي";
    }
    if (connected && !wasConnected && database) syncPendingChanges();
  }
  function syncPendingChanges() {
    PATHS.forEach(function (path) {
      if (localStorage.getItem("et_pending_" + path) !== "1") return;
      const local = readLocal(path) || [];
      database.ref("el_tagroba/" + path).once("value").then(function (snapshot) {
        const remote = normalizeRecords(snapshot.val());
        const merged = new Map(remote.map(function (record) { return [record.id, record]; }));
        local.forEach(function (record) { merged.set(record.id, record); });
        return database.ref("el_tagroba/" + path).set(Array.from(merged.values()));
      }).then(function () {
        localStorage.removeItem("et_pending_" + path);
      }).catch(function (error) {
        console.error("Could not sync offline " + path + " changes.", error);
        showToast("تعذر رفع التغييرات المحفوظة محلياً.");
      });
    });
  }
  function initCloud() {
    if (!window.firebase || !firebase.database || !FIREBASE_DB_URL) {
      setConnection(false);
      return;
    }
    try {
      if (!firebase.apps.length) firebase.initializeApp({ databaseURL: FIREBASE_DB_URL });
      database = firebase.database();
      database.ref(".info/connected").on("value", function (snapshot) { setConnection(snapshot.val() === true); }, function (error) {
        console.error("Firebase connection watcher failed.", error);
        setConnection(false);
      });
      PATHS.forEach(function (path) {
        database.ref("el_tagroba/" + path).on("value", function (snapshot) {
          const value = snapshot.val();
          if (value === null && (path === "menu" || path === "tables")) {
            const seed = path === "menu" ? SEED_MENU : SEED_TABLES;
            database.ref("el_tagroba/" + path).set(seed).catch(function (error) {
              console.error("Could not initialize " + path + " in Firebase.", error);
            });
            return;
          }
          setStore(path, value, true);
        }, function (error) {
          console.error("Firebase subscription failed for " + path + ".", error);
          setConnection(false);
        });
      });
    } catch (error) {
      console.error("Firebase initialization failed.", error);
      database = null;
      setConnection(false);
    }
  }
  function persist(path) {
    writeLocal(path, store[path]);
    if (database && connected) {
      database.ref("el_tagroba/" + path).set(store[path]).catch(function (error) {
        console.error("Firebase write failed for " + path + "; local cache retained.", error);
        localStorage.setItem("et_pending_" + path, "1");
        showToast("تعذر المزامنة السحابية؛ تم الاحتفاظ بالبيانات محلياً.");
      });
    } else if (database) {
      localStorage.setItem("et_pending_" + path, "1");
    }
    notify(path);
  }
  function saveRecord(path, record) {
    const records = store[path].slice();
    const index = records.findIndex(function (item) { return item.id === record.id; });
    if (index < 0) records.unshift(record);
    else records[index] = record;
    store[path] = records;
    persist(path);
  }
  function updateRecord(path, id, updates) {
    const record = store[path].find(function (item) { return item.id === id; });
    if (!record) return null;
    const updated = Object.assign({}, record, updates, { updatedAt: new Date().toISOString() });
    saveRecord(path, updated);
    return updated;
  }
  function localInitialize() {
    PATHS.forEach(function (path) {
      const value = readLocal(path);
      if (value) store[path] = value;
      else if (path === "menu") store[path] = SEED_MENU.slice();
      else if (path === "tables") store[path] = SEED_TABLES.map(function (table) { return Object.assign({}, table); });
      else store[path] = [];
      writeLocal(path, store[path]);
    });
  }
  function id(prefix) {
    return prefix + "-" + Date.now().toString(36).toUpperCase() + "-" + Math.random().toString(36).slice(2, 6).toUpperCase();
  }
  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }
  function money(value) {
    return (Number(value) || 0).toLocaleString("ar-EG") + " ج.م";
  }
  function localDateISO(date) {
    const value = date || new Date();
    return [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
  }
  function showToast(message) {
    const element = document.getElementById("toast");
    if (!element) return;
    element.textContent = message;
    element.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { element.classList.remove("show"); }, 3000);
  }
  function createRecordId(prefix) { return id(prefix); }
  function formatDate(date, time) { return [date || "", time || ""].filter(Boolean).join(" — "); }
  function statusClass(status) {
    if (status === "preparing") return "preparing";
    if (status === "ready") return "ready";
    if (status === "delivered") return "delivered";
    if (status === "canceled" || status === "declined") return "canceled";
    if (status === "confirmed") return "confirmed";
    if (status === "arrived") return "arrived";
    return "";
  }
  function statusBadge(status, reservation) {
    const labels = reservation ? RES_STATUS_LABELS : STATUS_LABELS;
    return '<span class="status-badge ' + statusClass(status) + '">' + escapeHtml(labels[status] || status) + "</span>";
  }

  function initCustomer() {
    const categoryContainer = document.getElementById("category-pills");
    const menuGrid = document.getElementById("menu-grid");
    if (!categoryContainer || !menuGrid) return;
    let activeCategory = "الكل";
    let searchQuery = "";
    let cart = readCart();
    let orderType = "takeaway";
    let activeOrderId = localStorage.getItem("et_my_active_order_id") || "";
    let activeReservationId = localStorage.getItem("et_my_active_res_id") || "";

    function readCart() {
      try {
        const items = JSON.parse(localStorage.getItem("et_cart") || "[]");
        return Array.isArray(items) ? items : [];
      } catch (error) { return []; }
    }
    function persistCart() {
      localStorage.setItem("et_cart", JSON.stringify(cart));
      renderCart();
    }
    function renderMenu() {
      const categories = ["الكل"].concat(CATEGORIES.filter(function (category) {
        return store.menu.some(function (item) { return item.category === category; });
      }));
      categoryContainer.innerHTML = categories.map(function (category) {
        return '<button class="category-pill ' + (activeCategory === category ? "active" : "") + '" type="button" role="tab" aria-selected="' + (activeCategory === category) + '" data-category="' + escapeHtml(category) + '">' + escapeHtml(category) + "</button>";
      }).join("");
      const visible = store.menu.filter(function (item) {
        const categoryMatch = activeCategory === "الكل" || item.category === activeCategory;
        const query = searchQuery.trim().toLowerCase();
        const searchMatch = !query || (item.name + " " + item.description + " " + item.category).toLowerCase().includes(query);
        return categoryMatch && searchMatch;
      });
      menuGrid.innerHTML = visible.map(function (item) {
        const available = item.available !== false;
        const visual = item.image
          ? '<img src="' + escapeHtml(item.image) + '" alt="' + escapeHtml(item.name) + '" loading="lazy" onerror="this.remove();">'
          : escapeHtml(item.emoji || "☕");
        return '<article class="menu-card"><div class="menu-visual">' + visual + '<span class="availability-label ' + (available ? "" : "sold-out") + '">' + (available ? "متاح الآن" : "خلصان اليوم") + '</span></div><div class="menu-card-content"><h3>' + escapeHtml(item.name) + '</h3><p>' + escapeHtml(item.description || "اختيار لذيذ من منيو التجربة.") + '</p><div class="menu-card-bottom"><span class="price">' + money(item.price) + '</span><button class="add-cart" type="button" data-add="' + escapeHtml(item.id) + '" aria-label="أضف ' + escapeHtml(item.name) + '" ' + (available ? "" : "disabled") + '>+</button></div></div></article>';
      }).join("");
      document.getElementById("menu-empty").classList.toggle("hidden", visible.length > 0);
    }
    function getCartTotals() {
      const subtotal = cart.reduce(function (sum, line) { return sum + (Number(line.price) || 0) * line.quantity; }, 0);
      const delivery = orderType === "delivery" && subtotal > 0 ? 15 : 0;
      return { subtotal: subtotal, delivery: delivery, total: subtotal + delivery };
    }
    function renderCart() {
      cart = cart.filter(function (line) {
        const item = store.menu.find(function (entry) { return entry.id === line.id; });
        if (item) { line.name = item.name; line.price = Number(item.price); }
        return item && line.quantity > 0;
      });
      const cartItems = document.getElementById("cart-items");
      cartItems.innerHTML = cart.map(function (line) {
        return '<div class="cart-row"><div><div class="cart-row-name">' + escapeHtml(line.name) + '</div><div class="cart-row-price">' + money(line.price * line.quantity) + '</div></div><div class="quantity-control"><button type="button" data-cart-change="-1" data-id="' + escapeHtml(line.id) + '" aria-label="تقليل الكمية">−</button><strong>' + line.quantity + '</strong><button type="button" data-cart-change="1" data-id="' + escapeHtml(line.id) + '" aria-label="زيادة الكمية">+</button></div></div>';
      }).join("");
      const totals = getCartTotals();
      document.getElementById("cart-empty").classList.toggle("hidden", cart.length > 0);
      document.getElementById("cart-subtotal").textContent = money(totals.subtotal);
      document.getElementById("cart-total").textContent = money(totals.total);
      document.getElementById("checkout-total").textContent = money(totals.total);
      document.getElementById("cart-delivery-row").classList.toggle("hidden", totals.delivery === 0);
      document.getElementById("mobile-cart-count").textContent = cart.reduce(function (sum, line) { return sum + line.quantity; }, 0);
      document.getElementById("mobile-cart-total").textContent = money(totals.total);
      document.getElementById("mobile-cart-bar").classList.toggle("hidden", cart.length === 0 || cartOpen());
      localStorage.setItem("et_cart", JSON.stringify(cart));
    }
    function cartOpen() { return document.getElementById("cart-aside").classList.contains("drawer-open"); }
    function openCart() {
      document.getElementById("cart-aside").classList.add("drawer-open");
      document.getElementById("cart-backdrop").classList.add("visible");
      document.getElementById("cart-backdrop").classList.remove("hidden");
      renderCart();
    }
    function closeCart() {
      document.getElementById("cart-aside").classList.remove("drawer-open");
      document.getElementById("cart-backdrop").classList.remove("visible");
      setTimeout(function () {
        if (!cartOpen()) document.getElementById("cart-backdrop").classList.add("hidden");
      }, 280);
      renderCart();
    }
    function updateQuickLinks() {
      const activeOrder = store.orders.find(function (record) { return record.id === activeOrderId; });
      const activeReservation = store.reservations.find(function (record) { return record.id === activeReservationId; });
      const orderIsActive = !!activeOrderId && (!activeOrder || !["delivered", "canceled"].includes(activeOrder.status));
      const reservationIsActive = !!activeReservationId && (!activeReservation || ["pending", "confirmed"].includes(activeReservation.status));
      document.getElementById("quick-order-link").classList.toggle("hidden", !orderIsActive);
      document.getElementById("quick-res-link").classList.toggle("hidden", !reservationIsActive);
      document.getElementById("tracker-section").classList.toggle("hidden", !activeOrderId);
    }
    function renderOrderTracker(orders) {
      const section = document.getElementById("tracker-section");
      const card = document.getElementById("order-tracker-card");
      const order = orders.find(function (record) { return record.id === activeOrderId; });
      updateQuickLinks();
      if (!activeOrderId || !order) {
        section.classList.add("hidden");
        return;
      }
      section.classList.remove("hidden");
      if (order.status === "canceled") {
        card.innerHTML = '<div class="tracker-top"><div><h3>طلب #' + escapeHtml(order.id.slice(-8)) + '</h3><p>إجمالي الطلب: ' + money(order.total) + '</p></div>' + statusBadge("canceled", false) + '</div><div class="tracker-canceled">تم إلغاء الطلب. تواصل معنا لو محتاج أي مساعدة.</div>';
        return;
      }
      const steps = ["تم استلام الطلب", "جاري التحضير", "جاهز / في الطريق", "تم التسليم"];
      const current = Math.max(0, ["new", "preparing", "ready", "delivered"].indexOf(order.status));
      card.innerHTML = '<div class="tracker-top"><div><h3>طلب #' + escapeHtml(order.id.slice(-8)) + '</h3><p>الإجمالي: ' + money(order.total) + " · " + escapeHtml(order.typeLabel || "طلب") + '</p></div>' + statusBadge(order.status, false) + '</div><div class="stepper">' + steps.map(function (step, index) {
        return '<div class="step ' + (index < current ? "done" : "") + " " + (index === current ? "current" : "") + '"><span class="step-number">' + (index < current ? "✓" : index + 1) + '</span><span>' + step + "</span></div>";
      }).join("") + "</div>";
    }
    function renderReservationTracker(reservations) {
      const panel = document.getElementById("reservation-tracker");
      const reservation = reservations.find(function (record) { return record.id === activeReservationId; });
      updateQuickLinks();
      if (!activeReservationId || !reservation) {
        panel.classList.add("hidden");
        return;
      }
      panel.classList.remove("hidden");
      const assigned = reservation.tableName ? '<div class="assigned-table"><span>ترابيزتك جاهزة</span><strong>ترابيزة ' + escapeHtml(reservation.tableName) + " — " + escapeHtml(reservation.tableZone || reservation.zone) + "</strong></div>" : "";
      panel.innerHTML = '<h3>متابعة الحجز ' + statusBadge(reservation.status || "pending", true) + '</h3><div class="reservation-id">رقم الحجز: #RES-' + escapeHtml(reservation.id.slice(-8)) + '</div>' + assigned + '<div class="reservation-details"><span>📅 ' + escapeHtml(formatDate(reservation.date, reservation.time)) + '</span><span>👥 ' + escapeHtml(reservation.guests) + ' أفراد · ' + escapeHtml(reservation.zone) + '</span></div>';
    }
    categoryContainer.addEventListener("click", function (event) {
      const button = event.target.closest("[data-category]");
      if (!button) return;
      activeCategory = button.dataset.category;
      renderMenu();
    });
    menuGrid.addEventListener("click", function (event) {
      const button = event.target.closest("[data-add]");
      if (!button) return;
      const item = store.menu.find(function (entry) { return entry.id === button.dataset.add; });
      if (!item || item.available === false) return;
      const existing = cart.find(function (line) { return line.id === item.id; });
      if (existing) existing.quantity += 1;
      else cart.push({ id: item.id, name: item.name, price: Number(item.price), quantity: 1 });
      persistCart();
      showToast("اتضاف " + item.name + " للسلة");
    });
    document.getElementById("menu-search").addEventListener("input", function (event) {
      searchQuery = event.target.value;
      renderMenu();
    });
    document.querySelectorAll('input[name="orderType"]').forEach(function (input) {
      input.addEventListener("change", function () {
        orderType = input.value;
        document.getElementById("customer-table-wrap").classList.toggle("hidden", orderType !== "dine-in");
        document.getElementById("customer-table").required = orderType === "dine-in";
        document.getElementById("delivery-hint").classList.toggle("hidden", orderType !== "delivery");
        document.getElementById("delivery-address-wrap").classList.toggle("hidden", orderType !== "delivery");
        document.querySelector('#delivery-address-wrap input').required = orderType === "delivery";
        renderCart();
      });
    });
    document.getElementById("cart-items").addEventListener("click", function (event) {
      const button = event.target.closest("[data-cart-change]");
      if (!button) return;
      const line = cart.find(function (item) { return item.id === button.dataset.id; });
      if (line) line.quantity += Number(button.dataset.cartChange);
      cart = cart.filter(function (item) { return item.quantity > 0; });
      persistCart();
    });
    document.getElementById("mobile-cart-bar").addEventListener("click", openCart);
    document.getElementById("close-cart").addEventListener("click", closeCart);
    document.getElementById("cart-backdrop").addEventListener("click", closeCart);
    document.getElementById("checkout-form").addEventListener("submit", function (event) {
      event.preventDefault();
      if (!cart.length) { showToast("ضيف صنف واحد على الأقل قبل تأكيد الطلب."); return; }
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const formData = new FormData(form);
      const totals = getCartTotals();
      const order = {
        id: createRecordId("ORD"), customerName: String(formData.get("customerName")).trim(),
        phone: String(formData.get("phone")).trim(), address: String(formData.get("address") || "").trim(),
        items: cart.map(function (line) { return { id: line.id, name: line.name, price: line.price, quantity: line.quantity }; }),
        subtotal: totals.subtotal, deliveryFee: totals.delivery, total: totals.total, type: orderType,
        typeLabel: { "dine-in": "صالة" , takeaway: "تيك أواي", delivery: "دليفري" }[orderType],
        tableName: orderType === "dine-in" ? document.getElementById("customer-table").value.trim() : "",
        status: "new", createdAt: new Date().toISOString()
      };
      saveRecord("orders", order);
      activeOrderId = order.id;
      localStorage.setItem("et_my_active_order_id", activeOrderId);
      cart = [];
      persistCart();
      form.reset();
      orderType = "takeaway";
      document.querySelector('input[name="orderType"][value="takeaway"]').checked = true;
      document.getElementById("customer-table-wrap").classList.add("hidden");
      document.getElementById("customer-table").required = false;
      document.getElementById("delivery-hint").classList.add("hidden");
      document.getElementById("delivery-address-wrap").classList.add("hidden");
      closeCart();
      updateQuickLinks();
      renderOrderTracker(store.orders);
      document.getElementById("tracker-section").scrollIntoView({ behavior: "smooth" });
      showToast("وصلنا طلبك، شكراً لاختيارك التجربة!");
    });
    document.getElementById("forget-order").addEventListener("click", function () {
      localStorage.removeItem("et_my_active_order_id");
      activeOrderId = "";
      updateQuickLinks();
    });
    document.getElementById("reservation-form").addEventListener("submit", function (event) {
      event.preventDefault();
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const formData = new FormData(form);
      const reservation = {
        id: createRecordId("RES"), guests: String(formData.get("guests")),
        zone: String(formData.get("zone")), date: String(formData.get("date")),
        time: String(formData.get("time")), customerName: String(formData.get("customerName")).trim(),
        phone: String(formData.get("phone")).trim(), notes: String(formData.get("notes") || "").trim(),
        status: "pending", createdAt: new Date().toISOString()
      };
      saveRecord("reservations", reservation);
      activeReservationId = reservation.id;
      localStorage.setItem("et_my_active_res_id", activeReservationId);
      updateQuickLinks();
      renderReservationTracker(store.reservations);
      showToast("وصلنا طلب الحجز، هنأكد معادك قريب.");
      document.getElementById("reservation-tracker").scrollIntoView({ behavior: "smooth", block: "nearest" });
      form.reset();
    });
    const dateInput = document.querySelector('#reservation-form input[name="date"]');
    dateInput.min = localDateISO();
    document.getElementById("current-year").textContent = new Date().getFullYear();
    subscribe("menu", renderMenu);
    subscribe("orders", renderOrderTracker);
    subscribe("reservations", renderReservationTracker);
    updateQuickLinks();
    renderCart();
    document.addEventListener("keydown", function (event) { if (event.key === "Escape") closeCart(); });
    window.addEventListener("storage", function (event) {
      if (event.key === localKey("menu") || event.key === localKey("orders") || event.key === localKey("reservations")) {
        const path = event.key.slice(3);
        const value = readLocal(path);
        if (value) setStore(path, value, false);
      }
    });
  }

  function playNotificationBeep() {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      const context = new AudioContext();
      const now = context.currentTime;
      [880, 1174.66].forEach(function (frequency, index) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, now + index * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.12, now + index * 0.16 + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.16 + 0.22);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now + index * 0.16);
        oscillator.stop(now + index * 0.16 + 0.24);
      });
      setTimeout(function () { context.close(); }, 600);
    } catch (error) {
      console.warn("Notification sound is unavailable.", error);
    }
  }
  function printThermalReceipt(order) {
    const lines = (order.items || []).map(function (item) {
      return '<div class="receipt-line"><span>' + escapeHtml(item.name) + " × " + Number(item.quantity) + '</span><b>' + money(Number(item.price) * Number(item.quantity)) + "</b></div>";
    }).join("");
    const popup = window.open("", "_blank", "width=360,height=640");
    if (!popup) {
      showToast("اسمح بالنوافذ المنبثقة لطباعة الإيصال.");
      return;
    }
    popup.document.write('<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>إيصال التجربة</title><style>@page{size:80mm auto;margin:4mm}*{box-sizing:border-box}body{width:72mm;margin:0 auto;font:12px Arial,sans-serif;color:#111;line-height:1.6}.center{text-align:center}.brand{font-size:20px;font-weight:bold}.rule{border-top:1px dashed #555;margin:10px 0}.receipt-line,.total{display:flex;justify-content:space-between;gap:4px}.total{font-weight:bold;font-size:15px;margin-top:8px}.small{font-size:10px;color:#444}</style></head><body><div class="center"><div class="brand">التجربة</div><div>كافيه ومطعم — حلوان</div><div class="small">إيصال رقم ' + escapeHtml(order.id) + '</div></div><div class="rule"></div><div>العميل: ' + escapeHtml(order.customerName || "كاشير") + '</div><div>النوع: ' + escapeHtml(order.typeLabel || "صالة") + '</div><div class="rule"></div>' + lines + '<div class="rule"></div><div class="receipt-line"><span>المجموع</span><b>' + money(order.subtotal || order.total) + '</b></div>' + (order.discount ? '<div class="receipt-line"><span>الخصم</span><b>-' + money(order.discount) + "</b></div>" : "") + (order.deliveryFee ? '<div class="receipt-line"><span>التوصيل</span><b>' + money(order.deliveryFee) + "</b></div>" : "") + '<div class="total"><span>الإجمالي</span><b>' + money(order.total) + '</b></div><div class="rule"></div><div class="center small">شكراً لزيارتكم — نورتونا ❤️</div><script>window.onload=function(){window.print();window.onafterprint=function(){window.close()}};<\/script></body></html>');
    popup.document.close();
  }

  function initAdmin() {
    const ordersGrid = document.getElementById("orders-grid");
    if (!ordersGrid) return;
    let orderFilter = "all";
    let posCart = [];
    let previousOrderIds = new Set(store.orders.map(function (order) { return order.id; }));
    let previousReservationIds = new Set(store.reservations.map(function (reservation) { return reservation.id; }));
    const tabButtons = document.querySelectorAll(".admin-tab");
    function openTab(tabId) {
      tabButtons.forEach(function (button) {
        const active = button.dataset.tab === tabId;
        button.classList.toggle("active", active);
        button.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".admin-panel").forEach(function (panel) { panel.classList.toggle("active", panel.id === tabId); });
    }
    tabButtons.forEach(function (button) {
      button.addEventListener("click", function () { openTab(button.dataset.tab); });
    });
    function renderKpis() {
      const today = localDateISO();
      const sales = store.orders.filter(function (order) {
        return order.status !== "canceled" && String(order.createdAt || "").slice(0, 10) === today;
      }).reduce(function (sum, order) { return sum + (Number(order.total) || 0); }, 0);
      document.getElementById("kpi-sales").textContent = money(sales);
      document.getElementById("kpi-orders").textContent = store.orders.length.toLocaleString("ar-EG");
      document.getElementById("kpi-active").textContent = store.orders.filter(function (order) { return ["new", "preparing", "ready"].includes(order.status); }).length.toLocaleString("ar-EG");
      document.getElementById("kpi-tables").textContent = store.tables.filter(function (table) { return table.status === "available"; }).length.toLocaleString("ar-EG") + " / " + store.tables.length.toLocaleString("ar-EG");
    }
    function renderOrders() {
      const filtered = store.orders.filter(function (order) { return orderFilter === "all" || order.status === orderFilter; });
      ordersGrid.innerHTML = filtered.map(function (order) {
        const lines = (order.items || []).map(function (item) {
          return "<div><span>" + escapeHtml(item.name) + " × " + Number(item.quantity) + "</span><span>" + money(Number(item.price) * Number(item.quantity)) + "</span></div>";
        }).join("");
        return '<article class="order-card"><div class="order-card-top"><div><h3>' + escapeHtml(order.customerName || "عميل") + '</h3><span class="muted">#' + escapeHtml(order.id.slice(-8)) + "</span></div>" + statusBadge(order.status, false) + '</div><div class="order-meta"><span>📞 ' + escapeHtml(order.phone || "—") + " · " + escapeHtml(order.typeLabel || "طلب") + (order.tableName ? " · " + escapeHtml(order.tableName) : "") + '</span><span>🕒 ' + escapeHtml(new Date(order.createdAt || Date.now()).toLocaleString("ar-EG")) + "</span>" + (order.address ? '<span>📍 ' + escapeHtml(order.address) + "</span>" : "") + '</div><div class="order-lines">' + lines + '</div><div class="order-total"><span>الإجمالي</span><span>' + money(order.total) + '</span></div><div class="action-grid"><button class="action-button" type="button" data-order-status="preparing" data-id="' + escapeHtml(order.id) + '">بدء التحضير</button><button class="action-button" type="button" data-order-status="ready" data-id="' + escapeHtml(order.id) + '">جاهز / في الطريق</button><button class="action-button success" type="button" data-order-status="delivered" data-id="' + escapeHtml(order.id) + '">تم التسليم</button><button class="action-button" type="button" data-print-order="' + escapeHtml(order.id) + '">🖨️ ريسيت</button><button class="action-button danger" type="button" data-order-status="canceled" data-id="' + escapeHtml(order.id) + '">إلغاء</button></div></article>';
      }).join("");
      document.getElementById("orders-empty").classList.toggle("hidden", filtered.length > 0);
    }
    document.getElementById("order-filters").addEventListener("click", function (event) {
      const button = event.target.closest("[data-filter]");
      if (!button) return;
      orderFilter = button.dataset.filter;
      document.querySelectorAll(".filter-pill").forEach(function (pill) { pill.classList.toggle("active", pill === button); });
      renderOrders();
    });
    ordersGrid.addEventListener("click", function (event) {
      const statusButton = event.target.closest("[data-order-status]");
      if (statusButton) {
        updateRecord("orders", statusButton.dataset.id, { status: statusButton.dataset.orderStatus });
        return;
      }
      const printButton = event.target.closest("[data-print-order]");
      if (printButton) {
        const order = store.orders.find(function (record) { return record.id === printButton.dataset.printOrder; });
        if (order) printThermalReceipt(order);
      }
    });
    function renderTables() {
      document.getElementById("tables-grid").innerHTML = store.tables.map(function (table) {
        const status = table.status || "available";
        const label = { available: "🟢 متاحة", reserved: "🟡 محجوزة", occupied: "🔴 مشغولة" }[status] || "🟢 متاحة";
        return '<article class="table-card"><div class="table-card-header"><h3>' + escapeHtml(table.name) + '</h3><span class="status-badge ' + (status === "occupied" ? "canceled" : status === "reserved" ? "" : "confirmed") + '">' + label + '</span></div><p>' + Number(table.seats) + ' مقاعد · ' + escapeHtml(table.zone) + '</p><div class="table-actions"><button type="button" data-table-status="available" data-id="' + escapeHtml(table.id) + '">متاحة</button><button type="button" data-table-status="reserved" data-id="' + escapeHtml(table.id) + '">محجوزة</button><button type="button" data-table-status="occupied" data-id="' + escapeHtml(table.id) + '">مشغولة</button><button class="bill-button" type="button" data-open-bill="' + escapeHtml(table.name) + '">🧾 فتح فاتورة</button></div></article>';
      }).join("");
    }
    document.getElementById("tables-grid").addEventListener("click", function (event) {
      const statusButton = event.target.closest("[data-table-status]");
      if (statusButton) {
        updateRecord("tables", statusButton.dataset.id, { status: statusButton.dataset.tableStatus });
        return;
      }
      const billButton = event.target.closest("[data-open-bill]");
      if (billButton) {
        document.getElementById("pos-reference").value = billButton.dataset.openBill;
        document.querySelector('input[name="posType"][value="dine-in"]').checked = true;
        openTab("pos-panel");
      }
    });
    function renderReservations() {
      const list = store.reservations.filter(function (reservation) { return !["arrived", "declined"].includes(reservation.status); });
      document.getElementById("reservations-grid").innerHTML = list.map(function (reservation) {
        const available = store.tables.filter(function (table) { return table.status === "available" || table.id === reservation.tableId; });
        const options = available.map(function (table) { return '<option value="' + escapeHtml(table.id) + '" ' + (table.id === reservation.tableId ? "selected" : "") + '>' + escapeHtml(table.name) + " — " + escapeHtml(table.zone) + " (" + table.seats + ")</option>"; }).join("");
        const selectedTable = store.tables.find(function (table) { return table.id === reservation.tableId; });
        return '<article class="reservation-card"><div class="reservation-card-top"><div><h3>' + escapeHtml(reservation.customerName) + '</h3><span class="muted">#RES-' + escapeHtml(reservation.id.slice(-8)) + '</span></div>' + statusBadge(reservation.status || "pending", true) + '</div><div class="reservation-meta"><span>📞 ' + escapeHtml(reservation.phone) + '</span><span>👥 ' + escapeHtml(reservation.guests) + ' أفراد · ' + escapeHtml(reservation.zone) + '</span><span>📅 ' + escapeHtml(formatDate(reservation.date, reservation.time)) + '</span>' + (reservation.notes ? '<span>📝 ' + escapeHtml(reservation.notes) + '</span>' : "") + (selectedTable ? '<span>🪑 الترابيزة: ' + escapeHtml(selectedTable.name) + " — " + escapeHtml(selectedTable.zone) + "</span>" : "") + '</div><label class="reservation-select">تعيين ترابيزة<select data-reservation-table="' + escapeHtml(reservation.id) + '"><option value="">اختار ترابيزة متاحة</option>' + options + '</select></label><div class="action-grid"><button class="action-button success" type="button" data-reservation-action="confirm" data-id="' + escapeHtml(reservation.id) + '">✅ تأكيد الحجز</button><button class="action-button" type="button" data-reservation-action="arrived" data-id="' + escapeHtml(reservation.id) + '">🎉 تسجيل وصول</button><button class="action-button danger" type="button" data-reservation-action="declined" data-id="' + escapeHtml(reservation.id) + '">❌ إلغاء / اعتذار</button></div></article>';
      }).join("");
      document.getElementById("reservations-empty").classList.toggle("hidden", list.length > 0);
    }
    document.getElementById("reservations-grid").addEventListener("click", function (event) {
      const button = event.target.closest("[data-reservation-action]");
      if (!button) return;
      const reservation = store.reservations.find(function (record) { return record.id === button.dataset.id; });
      if (!reservation) return;
      const selected = document.querySelector('[data-reservation-table="' + CSS.escape(reservation.id) + '"]');
      const tableId = selected ? selected.value : reservation.tableId;
      const table = store.tables.find(function (entry) { return entry.id === tableId; });
      const action = button.dataset.reservationAction;
      if (action === "confirm" && !table) { showToast("اختار ترابيزة متاحة الأول."); return; }
      if (action === "confirm") {
        const oldTable = store.tables.find(function (entry) { return entry.id === reservation.tableId; });
        if (oldTable && oldTable.id !== table.id) updateRecord("tables", oldTable.id, { status: "available" });
        updateRecord("tables", table.id, { status: "reserved" });
        updateRecord("reservations", reservation.id, { status: "confirmed", tableId: table.id, tableName: table.name, tableZone: table.zone });
      } else if (action === "arrived") {
        if (!table) { showToast("الحجز محتاج ترابيزة معينة قبل تسجيل الوصول."); return; }
        updateRecord("tables", table.id, { status: "occupied" });
        updateRecord("reservations", reservation.id, { status: "arrived" });
      } else {
        if (table) updateRecord("tables", table.id, { status: "available" });
        updateRecord("reservations", reservation.id, { status: "declined" });
      }
    });
    function renderMenuAdmin() {
      document.getElementById("admin-menu-grid").innerHTML = store.menu.map(function (item) {
        return '<article class="admin-menu-card"><div><h3>' + escapeHtml(item.name) + '</h3><p>' + escapeHtml(item.category) + " · " + money(item.price) + '</p><p>' + escapeHtml(item.description || "") + '</p></div><div class="admin-menu-actions"><button type="button" data-edit-item="' + escapeHtml(item.id) + '">✏️ تعديل</button><button class="available-toggle ' + (item.available === false ? "sold-out" : "") + '" type="button" data-toggle-item="' + escapeHtml(item.id) + '">' + (item.available === false ? "⛔ خلصان اليوم" : "✅ متاح") + "</button></div></article>";
      }).join("");
    }
    const modal = document.getElementById("menu-modal");
    const menuForm = document.getElementById("menu-item-form");
    function closeModal() { modal.classList.add("hidden"); }
    function editMenuItem(item) {
      menuForm.reset();
      menuForm.elements.id.value = item ? item.id : "";
      menuForm.elements.name.value = item ? item.name : "";
      menuForm.elements.description.value = item ? item.description || "" : "";
      menuForm.elements.category.value = item ? item.category : CATEGORIES[0];
      menuForm.elements.price.value = item ? item.price : "";
      menuForm.elements.image.value = item ? item.image || "" : "";
      document.getElementById("menu-modal-title").textContent = item ? "تعديل الصنف" : "إضافة صنف";
      modal.classList.remove("hidden");
      menuForm.elements.name.focus();
    }
    document.getElementById("add-menu-item").addEventListener("click", function () { editMenuItem(null); });
    document.getElementById("close-menu-modal").addEventListener("click", closeModal);
    modal.addEventListener("click", function (event) { if (event.target === modal) closeModal(); });
    document.addEventListener("keydown", function (event) { if (event.key === "Escape") closeModal(); });
    document.getElementById("admin-menu-grid").addEventListener("click", function (event) {
      const editButton = event.target.closest("[data-edit-item]");
      if (editButton) {
        editMenuItem(store.menu.find(function (item) { return item.id === editButton.dataset.editItem; }));
        return;
      }
      const toggleButton = event.target.closest("[data-toggle-item]");
      if (toggleButton) {
        const item = store.menu.find(function (entry) { return entry.id === toggleButton.dataset.toggleItem; });
        if (item) updateRecord("menu", item.id, { available: item.available === false });
      }
    });
    menuForm.addEventListener("submit", function (event) {
      event.preventDefault();
      if (!menuForm.reportValidity()) return;
      const data = new FormData(menuForm);
      const existing = store.menu.find(function (item) { return item.id === data.get("id"); });
      const item = {
        id: existing ? existing.id : createRecordId("ITEM"),
        name: String(data.get("name")).trim(),
        description: String(data.get("description") || "").trim(),
        category: String(data.get("category")),
        price: Number(data.get("price")),
        image: String(data.get("image") || "").trim(),
        emoji: existing ? existing.emoji : "🍽️",
        available: existing ? existing.available !== false : true
      };
      saveRecord("menu", item);
      closeModal();
      showToast("تم حفظ الصنف وتحديث المنيو.");
    });
    function renderPos() {
      document.getElementById("pos-menu-grid").innerHTML = store.menu.map(function (item) {
        return '<button class="pos-tile" type="button" data-pos-add="' + escapeHtml(item.id) + '" ' + (item.available === false ? "disabled" : "") + '><strong>' + escapeHtml(item.name) + '</strong><span>' + money(item.price) + "</span></button>";
      }).join("");
      renderPosCart();
    }
    function renderPosCart() {
      document.getElementById("pos-cart-items").innerHTML = posCart.map(function (line) {
        return '<div class="pos-cart-row"><span>' + escapeHtml(line.name) + " · " + money(line.price * line.quantity) + '</span><div class="quantity-control"><button type="button" data-pos-change="-1" data-id="' + escapeHtml(line.id) + '">−</button><strong>' + line.quantity + '</strong><button type="button" data-pos-change="1" data-id="' + escapeHtml(line.id) + '">+</button></div></div>';
      }).join("");
      const subtotal = posCart.reduce(function (sum, line) { return sum + line.price * line.quantity; }, 0);
      document.getElementById("pos-subtotal").textContent = money(subtotal);
      renderPosChange();
    }
    function renderPosChange() {
      const subtotal = posCart.reduce(function (sum, line) { return sum + line.price * line.quantity; }, 0);
      const discount = Math.min(subtotal, Number(document.getElementById("pos-discount").value) || 0);
      const paid = Number(document.getElementById("pos-paid").value) || 0;
      document.getElementById("pos-change").textContent = money(Math.max(0, paid - (subtotal - discount)));
    }
    document.getElementById("pos-menu-grid").addEventListener("click", function (event) {
      const button = event.target.closest("[data-pos-add]");
      if (!button) return;
      const item = store.menu.find(function (entry) { return entry.id === button.dataset.posAdd; });
      if (!item || item.available === false) return;
      const existing = posCart.find(function (line) { return line.id === item.id; });
      if (existing) existing.quantity += 1;
      else posCart.push({ id: item.id, name: item.name, price: Number(item.price), quantity: 1 });
      renderPosCart();
    });
    document.getElementById("pos-cart-items").addEventListener("click", function (event) {
      const button = event.target.closest("[data-pos-change]");
      if (!button) return;
      const line = posCart.find(function (item) { return item.id === button.dataset.id; });
      if (line) line.quantity += Number(button.dataset.posChange);
      posCart = posCart.filter(function (item) { return item.quantity > 0; });
      renderPosCart();
    });
    document.getElementById("pos-discount").addEventListener("input", renderPosChange);
    document.getElementById("pos-paid").addEventListener("input", renderPosChange);
    document.getElementById("pos-form").addEventListener("submit", function (event) {
      event.preventDefault();
      if (!posCart.length) { showToast("اختار أصناف للفاتورة الأول."); return; }
      const subtotal = posCart.reduce(function (sum, line) { return sum + line.price * line.quantity; }, 0);
      const discount = Math.min(subtotal, Number(document.getElementById("pos-discount").value) || 0);
      const type = document.querySelector('input[name="posType"]:checked').value;
      const reference = document.getElementById("pos-reference").value.trim();
      const order = {
        id: createRecordId("POS"), customerName: reference || "عميل كاشير",
        phone: "", items: posCart.map(function (line) { return Object.assign({}, line); }),
        subtotal: subtotal, discount: discount, total: Math.max(0, subtotal - discount),
        type: type, typeLabel: { "dine-in": "صالة", takeaway: "تيك أواي", delivery: "دليفري" }[type],
        tableName: type === "dine-in" ? reference : "", status: "delivered", createdAt: new Date().toISOString(), source: "pos"
      };
      saveRecord("orders", order);
      posCart = [];
      document.getElementById("pos-form").reset();
      document.querySelector('input[name="posType"][value="dine-in"]').checked = true;
      renderPosCart();
      printThermalReceipt(order);
      showToast("تم حفظ الفاتورة.");
    });
    document.getElementById("admin-date").textContent = new Date().toLocaleDateString("ar-EG", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    subscribe("orders", function (orders) {
      renderOrders();
      renderKpis();
      const ids = new Set(orders.map(function (order) { return order.id; }));
      if (Array.from(ids).some(function (recordId) { return !previousOrderIds.has(recordId); })) playNotificationBeep();
      previousOrderIds = ids;
    });
    subscribe("reservations", function (reservations) {
      renderReservations();
      const ids = new Set(reservations.map(function (reservation) { return reservation.id; }));
      if (Array.from(ids).some(function (recordId) { return !previousReservationIds.has(recordId); })) playNotificationBeep();
      previousReservationIds = ids;
    });
    subscribe("tables", function () { renderTables(); renderKpis(); renderReservations(); });
    subscribe("menu", function () { renderMenuAdmin(); renderPos(); });
    window.addEventListener("storage", function (event) {
      if (event.key && event.key.indexOf("et_") === 0) {
        const path = event.key.slice(3);
        if (PATHS.includes(path)) {
          const value = readLocal(path);
          if (value) setStore(path, value, false);
        }
      }
    });
  }

  localInitialize();
  initCloud();
  if (document.body.dataset.page === "customer") initCustomer();
  if (document.body.dataset.page === "admin") initAdmin();
  window.playNotificationBeep = playNotificationBeep;
  window.printThermalReceipt = printThermalReceipt;
}());

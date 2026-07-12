/* Bingo Parroquial · frontend (login, roles, multi-bingo, trazabilidad) */
(() => {
  'use strict';

  const root = document.getElementById('app');
  const THEME_KEY = 'bingo_theme';
  const TOKEN_KEY = 'bingo_token';
  const BINGO_KEY = 'bingo_selected';

  // ----- Estado --------------------------------------------------------------
  const session = { token: localStorage.getItem(TOKEN_KEY) || null, user: null };
  const server = { bingos: [], bingoId: null, bingo: null, ventas: {}, zonas: [], asignaciones: {}, metodos: [], usuarios: [] };
  const ui = {
    booting: true,
    view: 'caja', // 'caja' | 'admin'
    tab: 'registrar', // registrar | tablero | stats
    adminTab: 'bingos', // bingos | vendedores
    theme: localStorage.getItem(THEME_KEY) || 'fiesta',
    // login
    loginMode: 'vendedor', // 'vendedor' | 'admin'
    login: { codigo: '', username: '', password: '' },
    loginError: null,
    busy: false,
    // caja
    inputMode: 'lista', textInput: '', blkDesde: '', cantidad: 10,
    seleccion: [], metodo: null, warn: null,
    filtro: '', filtroEstado: 'todos', detalle: null, showConfig: false,
    // grupos / zonas (solo admin)
    grupos: { zonaSel: null, input: '', nuevaZona: '', warn: null },
    // modales admin
    modal: null, form: {},
    toast: null, error: null,
  };
  let toastTimer = null;

  // ----- Utilidades ----------------------------------------------------------
  const money = (n) => Number(n || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const metodoById = (id) => server.metodos.find((m) => m.id === id) || {};
  const cfg = () => server.bingo || { precio: 5, min: 3450, max: 5450, estado: 'activo' };
  const zonaDeCarton = (n) => {
    const zid = server.asignaciones[n];
    const z = zid && server.zonas.find((x) => x.id === zid);
    return z ? z.nombre : 'Sin asignar';
  };

  function toast(msg, type = 'ok') {
    clearTimeout(toastTimer);
    ui.toast = { msg, type };
    render();
    toastTimer = setTimeout(() => { ui.toast = null; render(); }, 2800);
  }

  function themeVars() {
    if (ui.theme === 'premium')
      return { '--backdrop': '#0C0A1C', '--bg': '#17112B', '--surface': '#231B40', '--surface2': '#2D2456', '--ink': '#F6F0E2', '--soft': '#A99FC4', '--primary': '#E8B84B', '--primaryink': '#1A1230', '--accent': '#E8B84B', '--line': 'rgba(255,255,255,0.11)', '--headfrom': '#4A2F7E', '--headto': '#1C1338', '--good': '#3FD0B8', '--danger': '#FF6B6B' };
    return { '--backdrop': '#E8B23C', '--bg': '#FFF7EC', '--surface': '#FFFFFF', '--surface2': '#FFEFD8', '--ink': '#34200F', '--soft': '#9B7B58', '--primary': '#E23B2E', '--primaryink': '#FFFFFF', '--accent': '#F4B62C', '--line': 'rgba(52,32,15,0.11)', '--headfrom': '#E23B2E', '--headto': '#F47A2C', '--good': '#1B9E5A', '--danger': '#D8392B' };
  }

  // ----- API -----------------------------------------------------------------
  async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (session.token) headers.Authorization = 'Bearer ' + session.token;
    const res = await fetch(path, { ...opts, headers });
    if (res.status === 401) { clearSession(); render(); throw new Error('Sesión expirada'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Error de red');
    return data;
  }

  function clearSession() {
    session.token = null; session.user = null;
    localStorage.removeItem(TOKEN_KEY);
  }

  // ----- Arranque ------------------------------------------------------------
  async function init() {
    if (session.token) {
      try {
        const { user } = await api('/api/auth/me');
        session.user = user;
        await afterLogin();
        return;
      } catch (_) { clearSession(); }
    }
    ui.booting = false;
    render();
  }

  async function afterLogin() {
    ui.view = 'caja';
    try {
      await loadBingos();
      await loadState();
    } catch (e) { ui.error = e.message; }
    ui.booting = false;
    render();
  }

  async function loadBingos() {
    const { bingos } = await api('/api/bingos');
    server.bingos = bingos;
    // El vendedor recibe solo su bingo asignado; el guardado en localStorage es solo para admin.
    if (session.user && session.user.rol === 'admin') {
      const guardado = Number(localStorage.getItem(BINGO_KEY));
      const existe = bingos.some((b) => b.id === guardado);
      server.bingoId = existe ? guardado : (bingos[0] ? bingos[0].id : null);
    } else {
      server.bingoId = bingos[0] ? bingos[0].id : null;
    }
  }

  async function loadState() {
    if (!server.bingoId) { server.bingo = null; server.ventas = {}; server.asignaciones = {}; return; }
    const data = await api('/api/state?bingo=' + server.bingoId);
    server.bingo = data.bingo;
    server.zonas = data.zonas;
    server.asignaciones = data.asignaciones || {};
    server.metodos = data.metodos;
    server.ventas = data.ventas;
    if (ui.grupos.zonaSel && !server.zonas.some((z) => z.id === ui.grupos.zonaSel)) ui.grupos.zonaSel = null;
    if (session.user && session.user.rol === 'admin') localStorage.setItem(BINGO_KEY, String(server.bingoId));
  }

  // ----- Login ---------------------------------------------------------------
  async function loginVendedor() {
    if (ui.busy) return;
    ui.busy = true; ui.loginError = null; render();
    try {
      const { token, user } = await api('/api/auth/login-vendedor', { method: 'POST', body: JSON.stringify({ codigo: ui.login.codigo }) });
      session.token = token; session.user = user; localStorage.setItem(TOKEN_KEY, token);
      ui.login = { codigo: '', username: '', password: '' };
      ui.busy = false;
      await afterLogin();
    } catch (e) { ui.busy = false; ui.loginError = e.message; render(); }
  }

  async function loginAdmin() {
    if (ui.busy) return;
    ui.busy = true; ui.loginError = null; render();
    try {
      const { token, user } = await api('/api/auth/login-admin', { method: 'POST', body: JSON.stringify({ username: ui.login.username, password: ui.login.password }) });
      session.token = token; session.user = user; localStorage.setItem(TOKEN_KEY, token);
      ui.login = { codigo: '', username: '', password: '' };
      ui.busy = false;
      await afterLogin();
    } catch (e) { ui.busy = false; ui.loginError = e.message; render(); }
  }

  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
    clearSession();
    ui.view = 'caja'; ui.tab = 'registrar';
    render();
  }

  // ----- Caja: lógica de selección ------------------------------------------
  function parseNumeros(str) {
    const out = [];
    String(str).split(/[,\n]/).forEach((p) => {
      p = p.trim(); if (!p) return;
      const r = p.match(/^(\d+)\s*[-–]\s*(\d+)$/);
      if (r) { let a = +r[1], b = +r[2]; if (a > b) [a, b] = [b, a]; for (let n = a; n <= b; n++) out.push(n); }
      else if (/^\d+$/.test(p)) out.push(+p);
    });
    return out;
  }
  function addNums(nums) {
    if (!nums.length) { ui.warn = 'Ingresa al menos un número válido.'; return render(); }
    const { min, max } = cfg();
    const set = new Set(ui.seleccion);
    let invalid = 0, sold = 0, dup = 0;
    nums.forEach((n) => {
      if (n < min || n > max) return invalid++;
      if (server.ventas[n]) return sold++;
      if (set.has(n)) return dup++;
      set.add(n);
    });
    const parts = [];
    if (invalid) parts.push(invalid + ' fuera de rango');
    if (sold) parts.push(sold + ' ya vendido(s)');
    if (dup) parts.push(dup + ' repetido(s)');
    ui.seleccion = [...set].sort((a, b) => a - b);
    ui.textInput = ''; ui.blkDesde = '';
    ui.warn = parts.length ? 'Omitidos — ' + parts.join(', ') + '.' : null;
    render();
  }

  // ----- Acciones ------------------------------------------------------------
  const actions = {
    // login
    loginModo(el) { ui.loginMode = el.dataset.modo; ui.loginError = null; render(); },
    loginVendedor, loginAdmin,
    // sesión / navegación
    theme() { ui.theme = ui.theme === 'fiesta' ? 'premium' : 'fiesta'; localStorage.setItem(THEME_KEY, ui.theme); render(); },
    logout,
    view(el) { ui.view = el.dataset.view; ui.detalle = null; render(); },
    async bingoSel(el) {
      server.bingoId = Number(el.value);
      try { await loadState(); ui.seleccion = []; ui.metodo = null; } catch (e) { toast(e.message, 'warn'); }
      render();
    },
    tab(el) { ui.tab = el.dataset.tab; ui.detalle = null; render(); },
    adminTab(el) { ui.adminTab = el.dataset.atab; render(); },
    // caja
    mode(el) { ui.inputMode = el.dataset.mode; ui.warn = null; render(); },
    addLista() { addNums(parseNumeros(ui.textInput)); },
    cantMinus() { ui.cantidad = Math.max(1, ui.cantidad - 1); render(); },
    cantPlus() { ui.cantidad = Math.min(200, ui.cantidad + 1); render(); },
    addBloque() {
      const d = +ui.blkDesde;
      if (!d) { ui.warn = 'Indica el número inicial del bloque.'; return render(); }
      const nums = []; for (let i = 0; i < ui.cantidad; i++) nums.push(d + i);
      addNums(nums);
    },
    removeChip(el) { const n = +el.dataset.num; ui.seleccion = ui.seleccion.filter((x) => x !== n); render(); },
    clearSel() { ui.seleccion = []; ui.warn = null; render(); },
    metodo(el) { ui.metodo = el.dataset.metodo; render(); },
    async registrar() {
      if (!ui.seleccion.length) return toast('Agrega al menos un cartón', 'warn');
      if (!ui.metodo) return toast('Elige un método de pago', 'warn');
      try {
        const r = await api('/api/ventas', { method: 'POST', body: JSON.stringify({ bingo: server.bingoId, cards: ui.seleccion.slice(), metodo: ui.metodo }) });
        r.registrados.forEach((n) => { server.ventas[n] = { metodo: ui.metodo, precio: r.precio, fecha: Date.now(), vendedor: r.vendedor }; });
        const count = r.registrados.length;
        ui.seleccion = []; ui.metodo = null; ui.textInput = ''; ui.blkDesde = ''; ui.warn = null;
        if (count) toast('✓ ' + count + ' cartón(es) · S/ ' + money(r.total) + ' registrado', 'ok');
        else toast('Esos cartones ya estaban vendidos', 'warn');
      } catch (e) { toast(e.message, 'warn'); }
    },
    cell(el) {
      const n = +el.dataset.num; const v = server.ventas[n];
      if (v) { ui.detalle = { num: n, ...v }; render(); }
      else {
        if (cfg().estado !== 'activo') return toast('Este bingo está cerrado', 'warn');
        const set = new Set(ui.seleccion); set.add(n);
        ui.tab = 'registrar'; ui.seleccion = [...set].sort((a, b) => a - b);
        render(); toast('Cartón ' + n + ' agregado a la selección', 'ok');
      }
    },
    closeDetalle() { ui.detalle = null; render(); },
    async anular() {
      const n = ui.detalle.num;
      try { await api('/api/ventas/' + server.bingoId + '/' + n, { method: 'DELETE' }); delete server.ventas[n]; ui.detalle = null; toast('Venta del cartón ' + n + ' anulada', 'warn'); }
      catch (e) { toast(e.message, 'warn'); }
    },
    estado(el) { ui.filtroEstado = el.dataset.estado; render(); },
    // admin: grupos / zonas
    gZonaSel(el) { ui.grupos.zonaSel = Number(el.value) || null; ui.grupos.warn = null; render(); },
    async crearZona() {
      const nombre = ui.grupos.nuevaZona.trim();
      if (!nombre) return toast('Escribe el nombre de la zona', 'warn');
      try {
        const { id } = await api('/api/zonas', { method: 'POST', body: JSON.stringify({ bingo: server.bingoId, nombre }) });
        ui.grupos.nuevaZona = '';
        await loadState();
        ui.grupos.zonaSel = id;
        toast('Zona "' + nombre + '" creada', 'ok'); render();
      } catch (e) { toast(e.message, 'warn'); }
    },
    async asignarZona() {
      if (!ui.grupos.zonaSel) return toast('Elige primero una zona', 'warn');
      const nums = parseNumeros(ui.grupos.input);
      if (!nums.length) { ui.grupos.warn = 'Ingresa al menos un número válido.'; return render(); }
      const { min, max } = cfg();
      const validos = [...new Set(nums)].filter((n) => n >= min && n <= max);
      const fuera = nums.length - validos.length;
      if (!validos.length) { ui.grupos.warn = 'Todos los números están fuera del rango ' + min + '–' + max + '.'; return render(); }
      try {
        const r = await api('/api/zonas/asignar', { method: 'POST', body: JSON.stringify({ bingo: server.bingoId, zona: ui.grupos.zonaSel, cards: validos }) });
        ui.grupos.input = '';
        ui.grupos.warn = fuera ? 'Omitidos ' + fuera + ' fuera de rango.' : null;
        await loadState();
        toast('✓ ' + r.asignados + ' tarjeta(s) asignadas', 'ok'); render();
      } catch (e) { toast(e.message, 'warn'); }
    },
    async quitarZona(el) {
      const n = +el.dataset.num;
      try {
        await api('/api/zonas/asignar', { method: 'POST', body: JSON.stringify({ bingo: server.bingoId, zona: null, cards: [n] }) });
        await loadState();
        render();
      } catch (e) { toast(e.message, 'warn'); }
    },
    // admin: bingos
    nuevoBingo() { ui.modal = 'nuevoBingo'; ui.form = { nombre: '', fecha: '', precio: '5', min: '3450', max: '5450' }; render(); },
    async crearBingo() {
      try {
        await api('/api/bingos', { method: 'POST', body: JSON.stringify({ nombre: ui.form.nombre, fecha: ui.form.fecha || null, precio: Number(ui.form.precio), min: Number(ui.form.min), max: Number(ui.form.max) }) });
        ui.modal = null; await loadBingos(); toast('Bingo creado', 'ok'); render();
      } catch (e) { toast(e.message, 'warn'); }
    },
    async toggleBingo(el) {
      const id = Number(el.dataset.id); const b = server.bingos.find((x) => x.id === id); if (!b) return;
      const nuevo = b.estado === 'activo' ? 'cerrado' : 'activo';
      if (nuevo === 'cerrado' && !confirm('¿Cerrar "' + b.nombre + '"? No se podrán registrar más ventas.')) return;
      try { await api('/api/bingos/' + id, { method: 'PATCH', body: JSON.stringify({ estado: nuevo }) }); await loadBingos(); if (server.bingoId === id) await loadState(); toast('Bingo ' + (nuevo === 'activo' ? 'activado' : 'cerrado'), 'ok'); render(); }
      catch (e) { toast(e.message, 'warn'); }
    },
    async editarPrecio(el) {
      const id = Number(el.dataset.id); const b = server.bingos.find((x) => x.id === id); if (!b) return;
      const p = prompt('Nuevo precio por cartón (S/) para "' + b.nombre + '":', String(b.precio));
      if (p == null) return;
      try { await api('/api/bingos/' + id, { method: 'PATCH', body: JSON.stringify({ precio: Number(p) }) }); await loadBingos(); if (server.bingoId === id) await loadState(); toast('Precio actualizado', 'ok'); render(); }
      catch (e) { toast(e.message, 'warn'); }
    },
    async resetBingo(el) {
      const id = Number(el.dataset.id); const b = server.bingos.find((x) => x.id === id); if (!b) return;
      if (!confirm('¿Anular TODAS las ventas de "' + b.nombre + '"? Esto reinicia el bingo.')) return;
      try { await api('/api/bingos/' + id + '/reset', { method: 'POST' }); await loadBingos(); if (server.bingoId === id) await loadState(); toast('Bingo reiniciado', 'warn'); render(); }
      catch (e) { toast(e.message, 'warn'); }
    },
    // admin: usuarios
    async openVendedores() { try { const { usuarios } = await api('/api/usuarios'); server.usuarios = usuarios; } catch (e) { toast(e.message, 'warn'); } ui.adminTab = 'vendedores'; render(); },
    nuevoVendedor() { ui.modal = 'nuevoUsuario'; ui.form = { rol: 'vendedor', nombre: '', codigo: '', username: '', password: '', bingo: server.bingoId ? String(server.bingoId) : '' }; render(); },
    formRol(el) { ui.form.rol = el.value; render(); },
    formBingo(el) { ui.form.bingo = el.value; },
    async crearUsuario() {
      const body = ui.form.rol === 'admin'
        ? { rol: 'admin', nombre: ui.form.nombre, username: ui.form.username, password: ui.form.password }
        : { rol: 'vendedor', nombre: ui.form.nombre, codigo: ui.form.codigo, bingo: ui.form.bingo ? Number(ui.form.bingo) : null };
      try { await api('/api/usuarios', { method: 'POST', body: JSON.stringify(body) }); ui.modal = null; const { usuarios } = await api('/api/usuarios'); server.usuarios = usuarios; toast('Usuario creado', 'ok'); render(); }
      catch (e) { toast(e.message, 'warn'); }
    },
    async toggleUsuario(el) {
      const id = Number(el.dataset.id); const u = server.usuarios.find((x) => x.id === id); if (!u) return;
      try { await api('/api/usuarios/' + id, { method: 'PATCH', body: JSON.stringify({ activo: !u.activo }) }); const { usuarios } = await api('/api/usuarios'); server.usuarios = usuarios; render(); }
      catch (e) { toast(e.message, 'warn'); }
    },
    async cambiarCred(el) {
      const id = Number(el.dataset.id); const u = server.usuarios.find((x) => x.id === id); if (!u) return;
      if (u.rol === 'vendedor') {
        const c = prompt('Nuevo código de ingreso para ' + u.nombre + ':'); if (!c) return;
        try { await api('/api/usuarios/' + id, { method: 'PATCH', body: JSON.stringify({ codigo: c }) }); toast('Código actualizado (su sesión se cerró)', 'ok'); }
        catch (e) { toast(e.message, 'warn'); }
      } else {
        const p = prompt('Nueva contraseña para ' + u.nombre + ':'); if (!p) return;
        try { await api('/api/usuarios/' + id, { method: 'PATCH', body: JSON.stringify({ password: p }) }); toast('Contraseña actualizada', 'ok'); }
        catch (e) { toast(e.message, 'warn'); }
      }
    },
    asignarBingo(el) {
      const id = Number(el.dataset.id); const u = server.usuarios.find((x) => x.id === id); if (!u) return;
      ui.modal = 'asignarBingo';
      ui.form = { usuarioId: id, nombre: u.nombre, bingo: u.bingoId ? String(u.bingoId) : '' };
      render();
    },
    async guardarBingoVendedor() {
      try {
        await api('/api/usuarios/' + ui.form.usuarioId, { method: 'PATCH', body: JSON.stringify({ bingo: ui.form.bingo ? Number(ui.form.bingo) : null }) });
        ui.modal = null;
        const { usuarios } = await api('/api/usuarios'); server.usuarios = usuarios;
        toast('Bingo del vendedor actualizado', 'ok'); render();
      } catch (e) { toast(e.message, 'warn'); }
    },
    closeModal() { ui.modal = null; render(); },
    stop() {},
  };

  // ----- Estilos helpers -----------------------------------------------------
  const seg = (a) => `flex:1;padding:11px 6px;border-radius:10px;border:none;cursor:pointer;font-size:14px;font-weight:800;background:${a ? 'var(--surface)' : 'transparent'};color:${a ? 'var(--primary)' : 'var(--soft)'};box-shadow:${a ? '0 2px 7px rgba(0,0,0,0.13)' : 'none'};transition:all .15s;`;
  const estBtn = (e) => `flex:1;padding:9px 4px;border-radius:10px;border:2px solid ${ui.filtroEstado === e ? 'var(--primary)' : 'var(--line)'};background:${ui.filtroEstado === e ? 'var(--primary)' : 'var(--surface)'};color:${ui.filtroEstado === e ? 'var(--primaryink)' : 'var(--soft)'};font-weight:800;font-size:13px;cursor:pointer;transition:all .15s;`;
  const navBtn = (t) => `flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;padding:7px;background:none;border:none;cursor:pointer;font-size:11px;font-weight:800;color:${ui.tab === t ? 'var(--primary)' : 'var(--soft)'};transition:color .15s;`;
  const inputCss = 'width:100%;padding:14px 16px;border-radius:14px;border:2px solid var(--line);background:var(--surface);color:var(--ink);font-size:16px;font-weight:700;';
  const labelCss = 'display:block;font-size:12px;font-weight:800;color:var(--soft);margin-bottom:7px;text-transform:uppercase;letter-spacing:.6px;';
  const primaryBtn = 'width:100%;padding:15px;border-radius:14px;border:none;background:var(--primary);color:var(--primaryink);font-weight:800;font-size:16px;cursor:pointer;';

  // ----- Login view ----------------------------------------------------------
  function loginView() {
    const vend = ui.loginMode === 'vendedor';
    const campos = vend
      ? `<label style="${labelCss}">Código de ingreso</label>
         <input id="l_codigo" data-action="l_codigo" value="${esc(ui.login.codigo)}" placeholder="Tu código" autocomplete="off" style="${inputCss}text-align:center;letter-spacing:3px;font-size:20px;" />`
      : `<label style="${labelCss}">Usuario</label>
         <input id="l_username" data-action="l_username" value="${esc(ui.login.username)}" placeholder="admin" autocomplete="username" style="${inputCss}margin-bottom:14px;" />
         <label style="${labelCss}">Contraseña</label>
         <input id="l_password" data-action="l_password" type="password" value="${esc(ui.login.password)}" placeholder="••••••" autocomplete="current-password" style="${inputCss}" />`;
    const onEnter = vend ? 'loginVendedor' : 'loginAdmin';
    return `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--backdrop);padding:20px;">
      <div style="width:100%;max-width:380px;background:var(--bg);border-radius:24px;padding:28px 24px;box-shadow:0 20px 60px rgba(0,0,0,0.3);">
        <div style="text-align:center;margin-bottom:22px;">
          <div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:26px;color:var(--ink);">Bingo Parroquial</div>
          <div style="font-size:13px;font-weight:700;color:var(--soft);margin-top:2px;">Caja &amp; Administración</div>
        </div>
        <div style="display:flex;gap:6px;background:var(--surface2);padding:4px;border-radius:13px;margin-bottom:20px;">
          <button data-action="loginModo" data-modo="vendedor" style="${seg(vend)}">Vendedor</button>
          <button data-action="loginModo" data-modo="admin" style="${seg(!vend)}">Administrador</button>
        </div>
        <div data-enter="${onEnter}">${campos}</div>
        ${ui.loginError ? `<div style="margin-top:14px;background:rgba(216,57,43,0.12);border:1.5px solid var(--danger);color:var(--danger);border-radius:12px;padding:10px 13px;font-size:13px;font-weight:700;">${esc(ui.loginError)}</div>` : ''}
        <button data-action="${onEnter}" style="${primaryBtn}margin-top:20px;${ui.busy ? 'opacity:.6;' : ''}">${ui.busy ? 'Entrando…' : 'Entrar'}</button>
      </div>
    </div>`;
  }

  // ----- Caja: pantallas -----------------------------------------------------
  function screenRegistrar() {
    const { precio, min, max, estado } = cfg();
    const cerrado = estado !== 'activo';
    const haySel = ui.seleccion.length > 0;
    const can = haySel && !!ui.metodo && !cerrado;
    let registrarLabel = !haySel ? 'Agrega cartones' : !ui.metodo ? 'Elige el método de pago' : 'Registrar pago ✓';
    if (cerrado) registrarLabel = 'Bingo cerrado';

    const metodos = server.metodos.map((m) => {
      const sel = ui.metodo === m.id;
      return `<button data-action="metodo" data-metodo="${m.id}" style="flex:1;display:flex;flex-direction:column;align-items:center;gap:7px;padding:13px 4px;border-radius:15px;cursor:pointer;font-size:13px;font-weight:800;border:2px solid ${sel ? m.color : 'var(--line)'};background:${sel ? m.color : 'var(--surface)'};color:${sel ? '#fff' : 'var(--ink)'};transition:all .15s;box-shadow:${sel ? '0 4px 12px ' + m.color + '55' : 'none'};"><span style="width:11px;height:11px;border-radius:50%;background:${sel ? '#fff' : m.color};box-shadow:${sel ? 'none' : '0 0 0 3px ' + m.color + '22'};"></span>${m.label}</button>`;
    }).join('');

    const chips = ui.seleccion.map((n) => `<button data-action="removeChip" data-num="${n}" style="display:inline-flex;align-items:center;gap:7px;padding:8px 11px;border-radius:11px;border:1.5px solid var(--line);background:var(--surface2);color:var(--ink);font-weight:800;font-size:15px;cursor:pointer;">${n}<span style="color:var(--soft);font-size:15px;line-height:1;">×</span></button>`).join('');

    const inputBlock = ui.inputMode === 'lista'
      ? `<div><div style="display:flex;gap:8px;"><input id="textInput" data-action="textInput" value="${esc(ui.textInput)}" placeholder="Ej: 3450, 3452, 3460-3470" inputmode="text" style="flex:1;min-width:0;${inputCss}" /><button data-action="addLista" style="flex:none;padding:0 18px;border-radius:14px;border:none;background:var(--primary);color:var(--primaryink);font-weight:800;font-size:15px;cursor:pointer;">Añadir</button></div><p style="font-size:12px;color:var(--soft);margin:9px 2px 0;line-height:1.4;">Separa con comas. Usa guion para un bloque: <b style="color:var(--ink);">3460-3470</b>.</p></div>`
      : `<div><div style="display:flex;gap:10px;align-items:flex-end;"><div style="flex:1;"><span style="display:block;font-size:11px;font-weight:800;color:var(--soft);margin-bottom:5px;">Desde el número</span><input id="blkDesde" data-action="blkDesde" value="${esc(ui.blkDesde)}" inputmode="numeric" placeholder="${min}" style="${inputCss}font-weight:800;" /></div><div style="flex:1;"><span style="display:block;font-size:11px;font-weight:800;color:var(--soft);margin-bottom:5px;">Cantidad</span><div style="display:flex;align-items:center;background:var(--surface);border:2px solid var(--line);border-radius:13px;overflow:hidden;"><button data-action="cantMinus" style="flex:none;width:42px;height:46px;border:none;background:var(--surface2);color:var(--ink);font-size:22px;font-weight:800;cursor:pointer;">−</button><span style="flex:1;text-align:center;font-size:17px;font-weight:800;color:var(--ink);">${ui.cantidad}</span><button data-action="cantPlus" style="flex:none;width:42px;height:46px;border:none;background:var(--surface2);color:var(--ink);font-size:22px;font-weight:800;cursor:pointer;">+</button></div></div></div><button data-action="addBloque" style="width:100%;margin-top:11px;padding:13px;border-radius:13px;border:2px dashed var(--primary);background:transparent;color:var(--primary);font-weight:800;font-size:15px;cursor:pointer;">+ Generar bloque de ${ui.cantidad} cartones</button></div>`;

    return `<div>
      ${cerrado ? `<div style="margin-bottom:14px;background:rgba(216,57,43,0.10);border:1.5px solid var(--danger);color:var(--danger);border-radius:12px;padding:11px 14px;font-size:13px;font-weight:800;">Este bingo está cerrado. No se pueden registrar ventas.</div>` : ''}
      <section style="margin-bottom:16px;"><label style="${labelCss}">Números &nbsp;·&nbsp; del ${min} al ${max}</label>
        <div style="display:flex;gap:6px;background:var(--surface2);padding:4px;border-radius:13px;margin-bottom:12px;"><button data-action="mode" data-mode="lista" style="${seg(ui.inputMode === 'lista')}">Lista / rango</button><button data-action="mode" data-mode="bloque" style="${seg(ui.inputMode === 'bloque')}">Bloque por cantidad</button></div>
        ${inputBlock}
        ${ui.warn ? `<div style="margin-top:11px;background:rgba(244,150,30,0.13);border:1.5px solid rgba(244,150,30,0.5);color:var(--ink);border-radius:12px;padding:10px 13px;font-size:13px;font-weight:700;line-height:1.4;">${esc(ui.warn)}</div>` : ''}</section>
      ${haySel ? `<section style="margin-bottom:18px;background:var(--surface);border:2px solid var(--line);border-radius:18px;padding:15px;"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;"><span style="font-family:'Baloo 2',cursive;font-weight:800;color:var(--ink);font-size:17px;">${ui.seleccion.length} cartón(es) seleccionados</span><button data-action="clearSel" style="background:none;border:none;color:var(--primary);font-weight:800;font-size:13px;cursor:pointer;">Limpiar</button></div><div style="display:flex;flex-wrap:wrap;gap:8px;max-height:168px;overflow-y:auto;">${chips}</div></section>` : ''}
      <section style="margin-bottom:18px;"><label style="${labelCss}">Método de pago</label><div style="display:flex;gap:8px;">${metodos}</div></section>
      <div style="background:var(--surface2);border-radius:16px;padding:15px 17px;display:flex;justify-content:space-between;align-items:center;margin-bottom:13px;"><div><div style="font-size:11px;font-weight:800;color:var(--soft);text-transform:uppercase;letter-spacing:.6px;">Total a cobrar</div><div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:28px;color:var(--ink);line-height:1.1;">S/ ${money(ui.seleccion.length * precio)}</div></div><div style="text-align:right;font-size:13px;font-weight:700;color:var(--soft);">${ui.seleccion.length} × S/ ${money(precio)}</div></div>
      <button data-action="registrar" style="width:100%;padding:17px;border-radius:16px;border:none;cursor:${can ? 'pointer' : 'default'};font-family:'Baloo 2',cursive;font-weight:800;font-size:18px;background:${can ? 'var(--primary)' : 'var(--surface2)'};color:${can ? 'var(--primaryink)' : 'var(--soft)'};box-shadow:${can ? '0 6px 18px var(--accent)55' : 'none'};transition:all .15s;">${registrarLabel}</button>
    </div>`;
  }

  function screenTablero() {
    const { min, max } = cfg();
    const CAP = 600;
    const f = ui.filtro.trim();
    const filtered = [];
    for (let n = min; n <= max; n++) {
      if (f && !String(n).includes(f)) continue;
      const sold = !!server.ventas[n];
      if (ui.filtroEstado === 'vendidos' && !sold) continue;
      if (ui.filtroEstado === 'disponibles' && sold) continue;
      filtered.push(n);
    }
    const total = filtered.length;
    const cells = filtered.slice(0, CAP).map((n) => {
      const v = server.ventas[n]; const m = v && metodoById(v.metodo);
      const style = v && m && m.color ? `background:${m.color};color:#fff;border:2px solid ${m.color};box-shadow:0 2px 6px ${m.color}55;` : 'background:var(--surface);color:var(--soft);border:2px solid var(--line);';
      return `<button data-action="cell" data-num="${n}" style="aspect-ratio:1/1;display:flex;align-items:center;justify-content:center;border-radius:12px;cursor:pointer;font-size:14px;font-weight:800;padding:0;${style}">${n}</button>`;
    }).join('');
    const leyenda = [['var(--surface)', 'Disponible', 'border:2px solid var(--line);'], ['#7A2A90', 'Yape', ''], ['#1B9E5A', 'Efectivo', ''], ['#2D6FE0', 'Transfer.', '']].map(([c, l, b]) => `<span style="display:flex;align-items:center;gap:5px;"><span style="width:11px;height:11px;border-radius:4px;background:${c};${b}"></span>${l}</span>`).join('');
    return `<div>
      <div style="display:flex;gap:8px;margin-bottom:11px;"><input id="filtro" data-action="filtro" value="${esc(ui.filtro)}" placeholder="Buscar cartón…" inputmode="numeric" style="${inputCss}" /></div>
      <div style="display:flex;gap:7px;margin-bottom:13px;"><button data-action="estado" data-estado="todos" style="${estBtn('todos')}">Todos</button><button data-action="estado" data-estado="vendidos" style="${estBtn('vendidos')}">Vendidos</button><button data-action="estado" data-estado="disponibles" style="${estBtn('disponibles')}">Disponibles</button></div>
      <div style="display:flex;flex-wrap:wrap;gap:13px;align-items:center;margin-bottom:13px;font-size:11px;font-weight:800;color:var(--soft);">${leyenda}</div>
      <div style="font-size:13px;font-weight:700;color:var(--soft);margin-bottom:11px;">${total} cartones · toca uno vendido para ver o anular</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;">${cells}</div>
      ${total > CAP ? `<div style="text-align:center;margin-top:16px;padding:14px;background:var(--surface2);border-radius:13px;font-size:13px;font-weight:700;color:var(--soft);line-height:1.4;">Mostrando los primeros ${CAP} de ${total}.<br>Usa el buscador o los filtros para acotar.</div>` : ''}
    </div>`;
  }

  function screenStats() {
    const { precio, min, max } = cfg();
    const total = max - min + 1;
    const entries = Object.entries(server.ventas);
    const vendidos = entries.length;
    const disponibles = total - vendidos;
    const pct = total ? Math.round((vendidos / total) * 100) : 0;
    const recaudacion = entries.reduce((s, [, v]) => s + (v.precio ?? precio), 0);
    const metodoStats = server.metodos.map((m) => {
      const list = entries.filter(([, v]) => v.metodo === m.id); const c = list.length;
      const monto = list.reduce((s, [, v]) => s + (v.precio ?? precio), 0); const p = vendidos ? Math.round((c / vendidos) * 100) : 0;
      return `<div style="padding:13px 0;border-bottom:1.5px solid var(--line);"><div style="display:flex;align-items:center;gap:9px;margin-bottom:8px;"><span style="width:12px;height:12px;border-radius:50%;background:${m.color};flex:none;"></span><span style="font-weight:800;color:var(--ink);font-size:15px;flex:1;">${m.label}</span><span style="font-weight:800;color:var(--ink);font-size:15px;">S/ ${money(monto)}</span></div><div style="display:flex;align-items:center;gap:10px;"><div style="flex:1;height:9px;background:var(--surface2);border-radius:99px;overflow:hidden;"><div style="width:${vendidos ? (c / vendidos) * 100 : 0}%;height:100%;background:${m.color};border-radius:inherit;transition:width .4s;"></div></div><span style="font-size:12px;font-weight:800;color:var(--soft);min-width:74px;text-align:right;">${c} · ${p}%</span></div></div>`;
    }).join('');
    const zmap = {};
    entries.forEach(([n, v]) => { const z = zonaDeCarton(Number(n)); if (!zmap[z]) zmap[z] = { count: 0, monto: 0 }; zmap[z].count++; zmap[z].monto += v.precio ?? precio; });
    const zonaStats = Object.entries(zmap).map(([z, d]) => ({ z, ...d, pct: vendidos ? Math.round((d.count / vendidos) * 100) : 0 })).sort((a, b) => b.count - a.count).map((z) => `<div style="padding:13px 0;border-bottom:1.5px solid var(--line);"><div style="display:flex;align-items:center;gap:9px;margin-bottom:8px;"><span style="font-weight:800;color:var(--ink);font-size:15px;flex:1;">${esc(z.z)}</span><span style="font-weight:800;color:var(--ink);font-size:15px;">S/ ${money(z.monto)}</span></div><div style="display:flex;align-items:center;gap:10px;"><div style="flex:1;height:9px;background:var(--surface2);border-radius:99px;overflow:hidden;"><div style="width:${vendidos ? (z.count / vendidos) * 100 : 0}%;height:100%;background:var(--accent);border-radius:inherit;transition:width .4s;"></div></div><span style="font-size:12px;font-weight:800;color:var(--soft);min-width:74px;text-align:right;">${z.count} · ${z.pct}%</span></div></div>`).join('');
    return `<div>
      <div style="background:var(--surface);border:2px solid var(--line);border-radius:18px;padding:18px;margin-bottom:14px;"><div style="font-size:12px;font-weight:800;color:var(--soft);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px;">Cartones vendidos</div><div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:38px;line-height:1;color:var(--ink);">${vendidos} <span style="font-size:20px;color:var(--soft);">/ ${total}</span></div><div style="height:12px;background:var(--surface2);border-radius:99px;overflow:hidden;margin:14px 0 9px;"><div style="width:${pct}%;height:100%;background:var(--good);border-radius:inherit;transition:width .5s;"></div></div><div style="display:flex;justify-content:space-between;font-size:13px;font-weight:800;"><span style="color:var(--good);">${pct}% vendido</span><span style="color:var(--soft);">${disponibles} disponibles</span></div></div>
      <div style="background:linear-gradient(135deg,var(--headfrom),var(--headto));border-radius:18px;padding:18px;margin-bottom:18px;color:#fff;position:relative;overflow:hidden;"><div style="position:absolute;top:-20px;right:-20px;width:100px;height:100px;border-radius:50%;background:rgba(255,255,255,0.12);"></div><div style="font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.6px;opacity:.9;position:relative;">Recaudación total</div><div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:40px;line-height:1.05;position:relative;">S/ ${money(recaudacion)}</div><div style="font-size:13px;font-weight:700;opacity:.92;margin-top:4px;position:relative;">Precio por cartón: S/ ${money(precio)}</div></div>
      <div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:17px;color:var(--ink);margin-bottom:11px;">Por método de pago</div>
      <div style="background:var(--surface);border:2px solid var(--line);border-radius:18px;padding:6px 16px;margin-bottom:18px;">${metodoStats}</div>
      <div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:17px;color:var(--ink);margin-bottom:11px;">Por grupo / zona</div>
      ${vendidos ? `<div style="background:var(--surface);border:2px solid var(--line);border-radius:18px;padding:6px 16px;">${zonaStats}</div>` : `<div style="background:var(--surface2);border-radius:14px;padding:18px;text-align:center;font-size:13px;font-weight:700;color:var(--soft);">Aún no hay ventas registradas.</div>`}
    </div>`;
  }

  function screenGrupos() {
    const { min, max } = cfg();
    const counts = {};
    Object.values(server.asignaciones).forEach((zid) => { counts[zid] = (counts[zid] || 0) + 1; });
    const opciones = server.zonas.map((z) => `<option value="${z.id}" ${z.id === ui.grupos.zonaSel ? 'selected' : ''}>${esc(z.nombre)} (${counts[z.id] || 0})</option>`).join('');
    const asignadas = ui.grupos.zonaSel
      ? Object.entries(server.asignaciones).filter(([, zid]) => zid === ui.grupos.zonaSel).map(([n]) => Number(n)).sort((a, b) => a - b)
      : [];
    const chips = asignadas.map((n) => {
      const v = server.ventas[n]; const m = v && metodoById(v.metodo);
      const dot = v ? `<span title="Vendido · ${m.label || v.metodo}" style="width:8px;height:8px;border-radius:50%;background:${(m && m.color) || 'var(--good)'};flex:none;"></span>` : '';
      return `<button data-action="quitarZona" data-num="${n}" style="display:inline-flex;align-items:center;gap:6px;padding:8px 11px;border-radius:11px;border:1.5px solid var(--line);background:var(--surface2);color:var(--ink);font-weight:800;font-size:15px;cursor:pointer;">${dot}${n}<span style="color:var(--soft);font-size:15px;line-height:1;">×</span></button>`;
    }).join('');
    return `<div>
      <section style="margin-bottom:18px;"><label style="${labelCss}">Grupo / Zona de este bingo</label>
        ${server.zonas.length
          ? `<select id="gZonaSel" data-action="gZonaSel" style="${inputCss}appearance:none;-webkit-appearance:none;cursor:pointer;"><option value="">— Elige una zona —</option>${opciones}</select>`
          : `<div style="background:var(--surface2);border-radius:14px;padding:16px;text-align:center;font-size:13px;font-weight:700;color:var(--soft);">Este bingo aún no tiene zonas. Crea la primera aquí abajo.</div>`}</section>
      <section style="margin-bottom:18px;"><label style="${labelCss}">Nueva zona</label>
        <div style="display:flex;gap:8px;"><input id="gNuevaZona" data-action="gNuevaZona" value="${esc(ui.grupos.nuevaZona)}" placeholder="Ej: Grupo Juvenil" style="flex:1;min-width:0;${inputCss}" /><button data-action="crearZona" style="flex:none;padding:0 18px;border-radius:14px;border:none;background:var(--primary);color:var(--primaryink);font-weight:800;font-size:15px;cursor:pointer;">Crear</button></div></section>
      ${ui.grupos.zonaSel ? `
      <section style="margin-bottom:16px;"><label style="${labelCss}">Asignar tarjetas &nbsp;·&nbsp; del ${min} al ${max}</label>
        <div style="display:flex;gap:8px;"><input id="gInput" data-action="gInput" value="${esc(ui.grupos.input)}" placeholder="Ej: 3450, 3452, 3460-3470" inputmode="text" style="flex:1;min-width:0;${inputCss}" /><button data-action="asignarZona" style="flex:none;padding:0 18px;border-radius:14px;border:none;background:var(--primary);color:var(--primaryink);font-weight:800;font-size:15px;cursor:pointer;">Asignar</button></div>
        <p style="font-size:12px;color:var(--soft);margin:9px 2px 0;line-height:1.4;">Separa con comas. Usa guion para un bloque: <b style="color:var(--ink);">3460-3470</b>. Puedes asignar tarjetas vendidas o disponibles.</p>
        ${ui.grupos.warn ? `<div style="margin-top:11px;background:rgba(244,150,30,0.13);border:1.5px solid rgba(244,150,30,0.5);color:var(--ink);border-radius:12px;padding:10px 13px;font-size:13px;font-weight:700;line-height:1.4;">${esc(ui.grupos.warn)}</div>` : ''}</section>
      <section style="background:var(--surface);border:2px solid var(--line);border-radius:18px;padding:15px;">
        <div style="font-family:'Baloo 2',cursive;font-weight:800;color:var(--ink);font-size:17px;margin-bottom:12px;">${asignadas.length} tarjeta(s) en esta zona</div>
        ${asignadas.length ? `<div style="display:flex;flex-wrap:wrap;gap:8px;max-height:280px;overflow-y:auto;">${chips}</div><p style="font-size:12px;color:var(--soft);margin:10px 2px 0;">Toca una tarjeta (×) para quitarla de la zona.</p>` : `<div style="font-size:13px;font-weight:700;color:var(--soft);">Aún no hay tarjetas asignadas a esta zona.</div>`}
      </section>` : ''}
    </div>`;
  }

  // ----- Admin: pantallas ----------------------------------------------------
  function adminBingos() {
    const cards = server.bingos.map((b) => {
      const pct = b.total ? Math.round((b.vendidos / b.total) * 100) : 0;
      const activo = b.estado === 'activo';
      return `<div style="background:var(--surface);border:2px solid var(--line);border-radius:18px;padding:16px;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:10px;">
          <div><div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:18px;color:var(--ink);">${esc(b.nombre)}</div><div style="font-size:12px;font-weight:700;color:var(--soft);margin-top:2px;">${b.fecha ? esc(b.fecha) : 'sin fecha'} · S/ ${money(b.precio)} · #${b.min}–${b.max}</div></div>
          <span style="flex:none;font-size:11px;font-weight:800;padding:4px 10px;border-radius:99px;background:${activo ? 'rgba(27,158,90,0.15)' : 'var(--surface2)'};color:${activo ? 'var(--good)' : 'var(--soft)'};">${activo ? 'Activo' : 'Cerrado'}</span>
        </div>
        <div style="font-size:13px;font-weight:800;color:var(--ink);margin-bottom:6px;">${b.vendidos}/${b.total} vendidos · S/ ${money(b.vendidos * b.precio)}</div>
        <div style="height:8px;background:var(--surface2);border-radius:99px;overflow:hidden;margin-bottom:12px;"><div style="width:${pct}%;height:100%;background:var(--good);"></div></div>
        <div style="display:flex;flex-wrap:wrap;gap:7px;">
          <button data-action="editarPrecio" data-id="${b.id}" style="flex:1;min-width:90px;padding:9px;border-radius:10px;border:2px solid var(--line);background:var(--surface2);color:var(--ink);font-weight:800;font-size:13px;cursor:pointer;">Precio</button>
          <button data-action="toggleBingo" data-id="${b.id}" style="flex:1;min-width:90px;padding:9px;border-radius:10px;border:2px solid var(--line);background:var(--surface2);color:var(--ink);font-weight:800;font-size:13px;cursor:pointer;">${activo ? 'Cerrar' : 'Activar'}</button>
          <button data-action="resetBingo" data-id="${b.id}" style="flex:1;min-width:90px;padding:9px;border-radius:10px;border:2px solid var(--danger);background:transparent;color:var(--danger);font-weight:800;font-size:13px;cursor:pointer;">Reiniciar</button>
        </div>
      </div>`;
    }).join('');
    return `<div><button data-action="nuevoBingo" style="${primaryBtn}margin-bottom:16px;">+ Nuevo bingo</button>${cards || `<div style="text-align:center;color:var(--soft);font-weight:700;padding:30px;">Aún no hay bingos.</div>`}</div>`;
  }

  function adminVendedores() {
    const rows = server.usuarios.map((u) => `<div style="background:var(--surface);border:2px solid var(--line);border-radius:16px;padding:14px;margin-bottom:10px;display:flex;align-items:center;gap:12px;">
      <div style="width:42px;height:42px;border-radius:12px;background:var(--surface2);display:flex;align-items:center;justify-content:center;font-family:'Baloo 2',cursive;font-weight:800;font-size:18px;color:var(--ink);flex:none;">${esc(u.nombre.charAt(0).toUpperCase())}</div>
      <div style="flex:1;min-width:0;"><div style="font-weight:800;color:var(--ink);font-size:15px;">${esc(u.nombre)}</div><div style="font-size:12px;font-weight:700;color:var(--soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${u.rol === 'admin' ? 'Admin · ' + esc(u.username) : 'Vendedor · ' + u.ventas + ' ventas · ' + (u.bingoNombre ? esc(u.bingoNombre) : 'sin bingo')}${u.activo ? '' : ' · inactivo'}</div></div>
      ${u.rol === 'vendedor' ? `<button data-action="asignarBingo" data-id="${u.id}" title="Asignar bingo" style="flex:none;padding:8px 11px;border-radius:10px;border:2px solid var(--line);background:var(--surface2);color:var(--ink);font-weight:800;font-size:12px;cursor:pointer;">🎯</button>` : ''}
      <button data-action="cambiarCred" data-id="${u.id}" title="Cambiar credencial" style="flex:none;padding:8px 11px;border-radius:10px;border:2px solid var(--line);background:var(--surface2);color:var(--ink);font-weight:800;font-size:12px;cursor:pointer;">🔑</button>
      <button data-action="toggleUsuario" data-id="${u.id}" style="flex:none;padding:8px 11px;border-radius:10px;border:2px solid ${u.activo ? 'var(--line)' : 'var(--good)'};background:${u.activo ? 'var(--surface2)' : 'transparent'};color:${u.activo ? 'var(--soft)' : 'var(--good)'};font-weight:800;font-size:12px;cursor:pointer;">${u.activo ? 'Desactivar' : 'Activar'}</button>
    </div>`).join('');
    return `<div><button data-action="nuevoVendedor" style="${primaryBtn}margin-bottom:16px;">+ Nuevo usuario</button>${rows || `<div style="text-align:center;color:var(--soft);font-weight:700;padding:30px;">Sin usuarios.</div>`}</div>`;
  }

  // ----- Overlays (toast, detalle, modales admin) ----------------------------
  function overlays() {
    let html = '';
    if (ui.toast) {
      const ok = ui.toast.type === 'ok';
      html += `<div style="position:absolute;bottom:96px;left:50%;transform:translateX(-50%);max-width:88%;background:${ok ? 'var(--good)' : '#E2902B'};color:#fff;padding:13px 20px;border-radius:14px;font-weight:800;font-size:14px;box-shadow:0 8px 24px rgba(0,0,0,0.28);z-index:50;animation:toastIn .25s cubic-bezier(.2,.8,.2,1);text-align:center;line-height:1.35;">${esc(ui.toast.msg)}</div>`;
    }
    if (ui.detalle) {
      const m = metodoById(ui.detalle.metodo);
      const fecha = new Date(ui.detalle.fecha).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      html += sheet(`
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:18px;"><div style="width:62px;height:62px;border-radius:16px;background:${m.color || 'var(--primary)'};color:#fff;display:flex;align-items:center;justify-content:center;font-family:'Baloo 2',cursive;font-weight:800;font-size:22px;flex:none;">${ui.detalle.num}</div><div><div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:20px;color:var(--ink);">Cartón ${ui.detalle.num}</div><div style="font-size:13px;font-weight:700;color:var(--good);">Pagado · S/ ${money(ui.detalle.precio ?? cfg().precio)}</div></div></div>
        <div style="background:var(--surface2);border-radius:14px;padding:4px 16px;margin-bottom:16px;">
          ${detRow('Método', m.label || ui.detalle.metodo)}
          ${detRow('Grupo / Zona', zonaDeCarton(ui.detalle.num))}
          ${detRow('Vendedor', ui.detalle.vendedor || '—')}
          ${detRow('Registrado', fecha, true)}
        </div>
        <button data-action="anular" style="width:100%;padding:15px;border-radius:14px;border:2px solid var(--danger);background:transparent;color:var(--danger);font-weight:800;font-size:16px;cursor:pointer;">Anular venta</button>
        <button data-action="closeDetalle" style="width:100%;margin-top:9px;padding:13px;border-radius:14px;border:none;background:transparent;color:var(--soft);font-weight:800;font-size:15px;cursor:pointer;">Cerrar</button>`, 'closeDetalle');
    }
    if (ui.modal === 'nuevoBingo') {
      html += sheet(`<div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:20px;color:var(--ink);margin-bottom:16px;">Nuevo bingo</div>
        <label style="${labelCss}">Nombre</label><input id="f_nombre" data-action="f_nombre" value="${esc(ui.form.nombre)}" style="${inputCss}margin-bottom:13px;" />
        <label style="${labelCss}">Fecha</label><input id="f_fecha" data-action="f_fecha" type="date" value="${esc(ui.form.fecha)}" style="${inputCss}margin-bottom:13px;" />
        <div style="display:flex;gap:10px;margin-bottom:13px;"><div style="flex:1;"><label style="${labelCss}">Precio</label><input id="f_precio" data-action="f_precio" inputmode="decimal" value="${esc(ui.form.precio)}" style="${inputCss}" /></div></div>
        <div style="display:flex;gap:10px;margin-bottom:20px;"><div style="flex:1;"><label style="${labelCss}">Desde #</label><input id="f_min" data-action="f_min" inputmode="numeric" value="${esc(ui.form.min)}" style="${inputCss}" /></div><div style="flex:1;"><label style="${labelCss}">Hasta #</label><input id="f_max" data-action="f_max" inputmode="numeric" value="${esc(ui.form.max)}" style="${inputCss}" /></div></div>
        <button data-action="crearBingo" style="${primaryBtn}">Crear bingo</button>
        <button data-action="closeModal" style="width:100%;margin-top:9px;padding:13px;border-radius:14px;border:none;background:transparent;color:var(--soft);font-weight:800;font-size:15px;cursor:pointer;">Cancelar</button>`, 'closeModal');
    }
    if (ui.modal === 'nuevoUsuario') {
      const esAdmin = ui.form.rol === 'admin';
      html += sheet(`<div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:20px;color:var(--ink);margin-bottom:16px;">Nuevo usuario</div>
        <label style="${labelCss}">Rol</label>
        <select data-action="formRol" style="${inputCss}margin-bottom:13px;appearance:none;-webkit-appearance:none;cursor:pointer;"><option value="vendedor" ${!esAdmin ? 'selected' : ''}>Vendedor</option><option value="admin" ${esAdmin ? 'selected' : ''}>Administrador</option></select>
        <label style="${labelCss}">Nombre</label><input id="f_unombre" data-action="f_unombre" value="${esc(ui.form.nombre)}" style="${inputCss}margin-bottom:13px;" />
        ${esAdmin
          ? `<label style="${labelCss}">Usuario</label><input id="f_username" data-action="f_username" value="${esc(ui.form.username)}" autocomplete="off" style="${inputCss}margin-bottom:13px;" /><label style="${labelCss}">Contraseña</label><input id="f_password" data-action="f_password" type="password" value="${esc(ui.form.password)}" autocomplete="new-password" style="${inputCss}margin-bottom:20px;" />`
          : `<label style="${labelCss}">Código de ingreso</label><input id="f_codigo" data-action="f_codigo" value="${esc(ui.form.codigo)}" autocomplete="off" style="${inputCss}margin-bottom:13px;" /><p style="font-size:12px;color:var(--soft);margin:-6px 2px 13px;">Comparte este código con el vendedor; con él entrará a la caja.</p>
             <label style="${labelCss}">Bingo asignado</label><select data-action="formBingo" style="${inputCss}margin-bottom:20px;appearance:none;-webkit-appearance:none;cursor:pointer;"><option value="">— Sin asignar —</option>${server.bingos.map((b) => `<option value="${b.id}" ${String(b.id) === String(ui.form.bingo) ? 'selected' : ''}>${esc(b.nombre)}${b.estado === 'cerrado' ? ' (cerrado)' : ''}</option>`).join('')}</select>`}
        <button data-action="crearUsuario" style="${primaryBtn}">Crear usuario</button>
        <button data-action="closeModal" style="width:100%;margin-top:9px;padding:13px;border-radius:14px;border:none;background:transparent;color:var(--soft);font-weight:800;font-size:15px;cursor:pointer;">Cancelar</button>`, 'closeModal');
    }
    if (ui.modal === 'asignarBingo') {
      html += sheet(`<div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:20px;color:var(--ink);margin-bottom:16px;">Bingo de ${esc(ui.form.nombre)}</div>
        <label style="${labelCss}">Bingo asignado</label>
        <select data-action="formBingo" style="${inputCss}margin-bottom:20px;appearance:none;-webkit-appearance:none;cursor:pointer;"><option value="">— Sin asignar —</option>${server.bingos.map((b) => `<option value="${b.id}" ${String(b.id) === String(ui.form.bingo) ? 'selected' : ''}>${esc(b.nombre)}${b.estado === 'cerrado' ? ' (cerrado)' : ''}</option>`).join('')}</select>
        <button data-action="guardarBingoVendedor" style="${primaryBtn}">Guardar</button>
        <button data-action="closeModal" style="width:100%;margin-top:9px;padding:13px;border-radius:14px;border:none;background:transparent;color:var(--soft);font-weight:800;font-size:15px;cursor:pointer;">Cancelar</button>`, 'closeModal');
    }
    return html;
  }
  const detRow = (k, v, last) => `<div style="display:flex;justify-content:space-between;padding:11px 0;${last ? '' : 'border-bottom:1.5px solid var(--line);'}"><span style="color:var(--soft);font-weight:700;font-size:14px;">${k}</span><span style="color:var(--ink);font-weight:800;font-size:14px;">${esc(v)}</span></div>`;
  const sheet = (inner, closeAction) => `<div data-action="${closeAction}" style="position:absolute;inset:0;background:rgba(0,0,0,0.5);z-index:40;animation:fadeIn .15s ease;display:flex;align-items:flex-end;"><div data-action="stop" style="width:100%;max-height:92%;overflow-y:auto;background:var(--surface);border-radius:22px 22px 0 0;padding:22px 20px calc(22px + env(safe-area-inset-bottom));animation:sheetUp .22s cubic-bezier(.2,.8,.2,1);"><div style="width:42px;height:5px;border-radius:99px;background:var(--line);margin:0 auto 18px;"></div>${inner}</div></div>`;

  // ----- Render principal ----------------------------------------------------
  function render() {
    const active = document.activeElement;
    const focusId = active && active.id ? active.id : null;
    const selStart = focusId && 'selectionStart' in active ? active.selectionStart : null;
    const selEnd = focusId && 'selectionEnd' in active ? active.selectionEnd : null;

    const varStr = Object.entries(themeVars()).map(([k, v]) => `${k}:${v}`).join(';');

    let inner;
    if (ui.booting) {
      inner = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--backdrop);color:#fff;font-weight:800;">Cargando…</div>`;
    } else if (!session.user) {
      inner = loginView();
    } else {
      const isAdmin = session.user.rol === 'admin';
      let content, showNav = true;
      if (ui.view === 'admin') {
        showNav = false;
        const body = ui.adminTab === 'bingos' ? adminBingos() : adminVendedores();
        content = `<div style="display:flex;gap:6px;background:var(--surface2);padding:4px;border-radius:13px;margin-bottom:18px;"><button data-action="adminTab" data-atab="bingos" style="${seg(ui.adminTab === 'bingos')}">Bingos</button><button data-action="openVendedores" style="${seg(ui.adminTab === 'vendedores')}">Vendedores</button></div>${body}`;
      } else if (ui.error || !server.bingo) {
        content = `<div style="padding:40px 16px;text-align:center;color:var(--soft);font-weight:700;line-height:1.5;">${ui.error ? esc(ui.error) : 'No hay un bingo seleccionado.'}${isAdmin ? '<br><br>Crea uno en Administración.' : ''}</div>`;
      } else {
        if (ui.tab === 'grupos' && !isAdmin) ui.tab = 'registrar';
        content = ui.tab === 'registrar' ? screenRegistrar() : ui.tab === 'tablero' ? screenTablero() : ui.tab === 'grupos' ? screenGrupos() : screenStats();
      }

      const pillCss = 'background:rgba(255,255,255,0.18);border:1.5px solid rgba(255,255,255,0.3);color:#fff;font-weight:800;font-size:12px;padding:6px 10px;border-radius:99px;max-width:150px;';
      const bingoSel = isAdmin
        ? (server.bingos.length
          ? `<select id="bingoSelHdr" data-action="bingoSel" style="appearance:none;-webkit-appearance:none;cursor:pointer;${pillCss}">${server.bingos.map((b) => `<option style="color:#000;" value="${b.id}" ${b.id === server.bingoId ? 'selected' : ''}>${esc(b.nombre)}${b.estado === 'cerrado' ? ' (cerrado)' : ''}</option>`).join('')}</select>`
          : '')
        : `<span style="display:inline-block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${pillCss}">${server.bingo ? esc(server.bingo.nombre) : 'Sin bingo asignado'}</span>`;

      const nav = showNav ? `<nav style="position:absolute;bottom:0;left:0;right:0;background:var(--surface);border-top:1.5px solid var(--line);display:flex;padding:8px 6px calc(8px + env(safe-area-inset-bottom));box-shadow:0 -4px 20px rgba(0,0,0,0.06);">
        <button data-action="tab" data-tab="registrar" style="${navBtn('registrar')}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>Registrar</button>
        <button data-action="tab" data-tab="tablero" style="${navBtn('tablero')}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>Tablero</button>
        <button data-action="tab" data-tab="stats" style="${navBtn('stats')}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/></svg>Estadísticas</button>
        ${isAdmin ? `<button data-action="tab" data-tab="grupos" style="${navBtn('grupos')}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41L11 3.83A2 2 0 0 0 9.59 3.24H4a1 1 0 0 0-1 1v5.59c0 .53.21 1.04.59 1.41l9.58 9.59a2 2 0 0 0 2.83 0l4.59-4.59a2 2 0 0 0 0-2.83z"/><circle cx="7.5" cy="7.5" r="1"/></svg>Grupos</button>` : ''}
      </nav>` : '';

      inner = `<div style="width:100%;max-width:460px;height:100vh;height:100dvh;background:var(--bg);display:flex;flex-direction:column;position:relative;box-shadow:0 0 60px rgba(0,0,0,0.22);overflow:hidden;">
        <header style="background:linear-gradient(135deg,var(--headfrom),var(--headto));padding:16px 16px 14px;color:#fff;position:relative;overflow:hidden;flex:none;">
          <div style="position:absolute;top:-30px;right:-20px;width:120px;height:120px;border-radius:50%;background:rgba(255,255,255,0.10);"></div>
          <div style="display:flex;justify-content:space-between;align-items:flex-start;position:relative;gap:8px;">
            <div style="min-width:0;"><div style="font-family:'Baloo 2',cursive;font-weight:800;font-size:21px;line-height:1.05;">${ui.view === 'admin' ? 'Administración' : 'Bingo Parroquial'}</div><div style="font-size:12px;font-weight:700;opacity:.92;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(session.user.nombre)} · ${session.user.rol === 'admin' ? 'Admin' : 'Vendedor'}</div></div>
            <div style="display:flex;gap:6px;flex:none;"><button data-action="theme" style="background:rgba(255,255,255,0.18);border:1.5px solid rgba(255,255,255,0.35);color:#fff;font-weight:800;font-size:12px;padding:6px 10px;border-radius:999px;cursor:pointer;">${ui.theme === 'fiesta' ? 'Fiesta' : 'Premium'}</button><button data-action="logout" title="Salir" style="background:rgba(255,255,255,0.18);border:1.5px solid rgba(255,255,255,0.35);color:#fff;font-weight:800;font-size:12px;padding:6px 10px;border-radius:999px;cursor:pointer;">Salir</button></div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:12px;position:relative;">
            ${ui.view === 'admin' ? '<span></span>' : bingoSel || '<span></span>'}
            ${isAdmin ? `<div style="display:flex;gap:4px;background:rgba(0,0,0,0.18);padding:3px;border-radius:99px;"><button data-action="view" data-view="caja" style="padding:6px 14px;border-radius:99px;border:none;cursor:pointer;font-weight:800;font-size:12px;background:${ui.view === 'caja' ? '#fff' : 'transparent'};color:${ui.view === 'caja' ? 'var(--headfrom)' : '#fff'};">Caja</button><button data-action="view" data-view="admin" style="padding:6px 14px;border-radius:99px;border:none;cursor:pointer;font-weight:800;font-size:12px;background:${ui.view === 'admin' ? '#fff' : 'transparent'};color:${ui.view === 'admin' ? 'var(--headfrom)' : '#fff'};">Config</button></div>` : ''}
          </div>
        </header>
        <main style="flex:1;overflow-y:auto;padding:18px 16px ${showNav ? '96px' : '24px'};">${content}</main>
        ${nav}
        ${overlays()}
      </div>`;
    }

    root.innerHTML = `<div style="${varStr};min-height:100vh;display:flex;justify-content:center;align-items:flex-start;background:var(--backdrop);">${inner}</div>`;

    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { el.focus(); if (selStart != null && el.setSelectionRange) { try { el.setSelectionRange(selStart, selEnd); } catch (_) {} } }
    }
  }

  // ----- Eventos (delegados) -------------------------------------------------
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    if (el.tagName === 'SELECT') return; // los selects reaccionan a change, no a click
    const a = el.dataset.action;
    if (a === 'stop') return e.stopPropagation();
    if (a.startsWith('l_') || a.startsWith('f_')) return; // inputs
    if (actions[a]) { e.stopPropagation(); actions[a](el); }
  });

  // Selects: disparan su acción al cambiar de valor (nunca en click, que cerraría el dropdown).
  root.addEventListener('change', (e) => {
    const el = e.target.closest('select[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (actions[a]) actions[a](el);
  });

  // Inputs: guardar valor sin re-render (salvo filtro, que refresca la grilla).
  root.addEventListener('input', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    switch (a) {
      case 'textInput': ui.textInput = el.value; break;
      case 'gInput': ui.grupos.input = el.value; break;
      case 'gNuevaZona': ui.grupos.nuevaZona = el.value; break;
      case 'blkDesde': ui.blkDesde = el.value.replace(/[^0-9]/g, ''); el.value = ui.blkDesde; break;
      case 'filtro': ui.filtro = el.value.replace(/[^0-9]/g, ''); el.value = ui.filtro; render(); break;
      case 'l_codigo': ui.login.codigo = el.value; break;
      case 'l_username': ui.login.username = el.value; break;
      case 'l_password': ui.login.password = el.value; break;
      case 'f_nombre': ui.form.nombre = el.value; break;
      case 'f_fecha': ui.form.fecha = el.value; break;
      case 'f_precio': ui.form.precio = el.value; break;
      case 'f_min': ui.form.min = el.value; break;
      case 'f_max': ui.form.max = el.value; break;
      case 'f_unombre': ui.form.nombre = el.value; break;
      case 'f_username': ui.form.username = el.value; break;
      case 'f_password': ui.form.password = el.value; break;
      case 'f_codigo': ui.form.codigo = el.value; break;
    }
  });

  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const el = e.target.closest('[data-action]');
    if (el && el.dataset.action === 'textInput') { e.preventDefault(); return actions.addLista(); }
    if (el && el.dataset.action === 'gInput') { e.preventDefault(); return actions.asignarZona(); }
    if (el && el.dataset.action === 'gNuevaZona') { e.preventDefault(); return actions.crearZona(); }
    const box = e.target.closest('[data-enter]');
    if (box && actions[box.dataset.enter]) { e.preventDefault(); actions[box.dataset.enter](); }
  });

  render();
  init();
})();

(() => {
  if (!requireAuth('admin')) return;

  const $ = (id) => document.getElementById(id);
  const REFRESH_MS = 15000;

  let users = [];       // la página actual de socios (búsqueda, filtro y páginas van en el servidor)
  let usersPage = 1;
  let usersPages = 0;
  let usersStats = { total: 0, activos: 0 };
  let usersRequest = 0; // para descartar respuestas que llegan tarde
  let searchTimer;
  const USERS_LIMIT = 25;
  let inside = [];
  let lastUpdate = null;
  let firstLoad = true;

  $('today').textContent = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const emptyRow = (cols, ico, title, text) => `
    <tr><td colspan="${cols}" class="empty-cell"><div class="empty">
      ${icon(ico, 38)}<b style="color:var(--text)">${title}</b><span>${text}</span>
    </div></td></tr>`;

  const userCell = (u, alt = false) => `
    <div class="cell-user">
      <span class="avatar sm ${alt ? 'alt' : ''}">${escapeHtml(initials(u?.nombre))}</span>
      <div class="meta"><span class="strong">${escapeHtml(u?.nombre || 'Usuario eliminado')}</span><small>@${escapeHtml(u?.username || '—')}</small></div>
    </div>`;

  function setStat(id, value, format) {
    if (firstLoad && typeof value === 'number') countUp($(id), value, format ? { format } : undefined);
    else $(id).textContent = format ? format(value) : value;
  }

  // ---------- Usuarios ----------
  function renderUsersPager() {
    $('usersPagerInfo').textContent = usersPages ? `Página ${usersPage} de ${usersPages}` : '—';
    $('usersPrev').disabled = usersPage <= 1;
    $('usersNext').disabled = usersPage >= usersPages;
  }

  function renderUsers() {
    const list = users;
    renderUsersPager();

    if (!list.length) {
      $('usersBody').innerHTML = emptyRow(7, 'search', 'Sin resultados', usersStats.total ? 'Prueba con otra búsqueda o filtro.' : 'Todavía no hay socios registrados.');
      return;
    }

    $('usersBody').innerHTML = list.map((u, i) => `
      <tr style="animation-delay:${Math.min(i, 15) * 25}ms">
        <td>${userCell(u, u.rol === 'admin')}</td>
        <td>${escapeHtml(u.email)}</td>
        <td>${escapeHtml(u.telefono || '—')}</td>
        <td>${u.rol === 'admin'
          ? `<span class="badge badge-accent">${icon('shield', 12)}Admin</span>`
          : u.rol === 'scanner'
            ? `<span class="badge badge-info">${icon('scan', 12)}Escáner</span>`
            : '<span class="badge badge-muted">Socio</span>'}</td>
        <td>${u.activo
          ? '<span class="badge badge-success"><span class="dot"></span>Activo</span>'
          : '<span class="badge badge-danger"><span class="dot"></span>Inactivo</span>'}</td>
        <td>${u.created_at ? fmtDate(u.created_at) : '—'}</td>
        <td class="col-actions"><div class="row-actions">
          <button class="btn btn-sm" data-edit="${escapeHtml(u.id)}" aria-label="Editar a ${escapeHtml(u.nombre)}">
            <span class="btn-label">${icon('edit', 14)}Editar</span><span class="spinner"></span>
          </button>
          ${u.rol === 'admin' ? '' : `
          <button class="btn btn-sm btn-icon ${u.activo ? 'is-danger' : ''}" data-status="${escapeHtml(u.id)}"
            title="${u.activo ? 'Desactivar cuenta' : 'Reactivar cuenta'}" aria-label="${u.activo ? 'Desactivar' : 'Reactivar'} a ${escapeHtml(u.nombre)}">
            ${icon(u.activo ? 'power' : 'check', 16)}
          </button>
          <button class="btn btn-sm btn-icon is-danger" data-delete="${escapeHtml(u.id)}" title="Eliminar cuenta" aria-label="Eliminar a ${escapeHtml(u.nombre)}">
            ${icon('trash', 16)}
          </button>`}
        </div></td>
      </tr>`).join('');
  }

  // ---------- Editar un usuario (solo contacto y facturación) ----------
  const BILLING = ['nombre_fiscal', 'nif_cif', 'direccion_cobro'];

  function openEditUser(u) {
    const billingChanged = (v) => BILLING.some((k) => v[k] !== String(u[k] ?? ''));

    openFormModal({
      title: `Editar a ${u.nombre}`,
      subtitle: `@${u.username} · ${u.rol === 'admin' ? 'Administrador' : u.rol === 'scanner' ? 'Escáner' : 'Socio'}`,
      icon: 'edit',
      notice: 'Solo puedes corregir datos de contacto y facturación. El usuario, el rol, el estado y la contraseña no se pueden modificar desde aquí.',
      sections: [
        {
          title: 'Datos de contacto', icon: 'user',
          note: 'Corrige erratas o actualiza los datos que hayan cambiado.',
          fields: [
            { name: 'nombre', label: 'Nombre', icon: 'user', value: u.nombre, required: true, maxlength: 60, validate: RULES.nombre },
            { name: 'email', label: 'Email', icon: 'mail', type: 'email', value: u.email, required: true, maxlength: 254, validate: RULES.email },
            { name: 'telefono', label: 'Teléfono', icon: 'phone', type: 'tel', value: u.telefono, maxlength: 20, validate: RULES.telefono },
            { name: 'direccion', label: 'Dirección postal', icon: 'pin', value: u.direccion, maxlength: 200, span: true, placeholder: 'Calle, número, código postal y ciudad' },
          ],
        },
        {
          title: 'Datos de facturación', icon: 'receipt',
          note: 'Modifícalos solo si el cliente lo ha pedido o para actualizar información comercial válida.',
          fields: [
            { name: 'nombre_fiscal', label: 'Nombre fiscal', icon: 'building', value: u.nombre_fiscal, maxlength: 120, placeholder: 'Nombre o razón social' },
            { name: 'nif_cif', label: 'NIF / CIF', icon: 'badge', value: u.nif_cif, maxlength: 15, placeholder: '12345678Z', validate: RULES.nif_cif },
            { name: 'direccion_cobro', label: 'Dirección de cobro', icon: 'pin', value: u.direccion_cobro, maxlength: 200, span: true },
            { name: 'solicitadoPorCliente', type: 'checkbox', required: true, span: true, showWhen: billingChanged,
              label: 'Confirmo que el cliente ha solicitado este cambio en sus datos de facturación' },
          ],
        },
      ],
      onSubmit: async (values, changed) => {
        const body = {};
        changed.forEach((k) => { body[k] = values[k]; });
        if (values.solicitadoPorCliente) body.solicitadoPorCliente = true;

        const { res, data } = await apiFetch(`/api/users/${encodeURIComponent(u.id)}`, { method: 'PATCH', body });
        if (res.ok && data.success) {
          const row = users.find((x) => x.id === u.id);
          if (row) Object.assign(row, data.user);
          renderUsers();
          return { ok: true, message: data.message };
        }
        return { ok: false, message: data.message, errors: data.errors };
      },
    });
  }

  // ---------- Activar / desactivar ----------
  function openStatusModal(u) {
    const turnOff = Boolean(u.activo);
    openFormModal({
      title: turnOff ? `Desactivar a ${u.nombre}` : `Reactivar a ${u.nombre}`,
      subtitle: `@${u.username}`,
      icon: turnOff ? 'power' : 'check',
      danger: turnOff,
      alwaysEnabled: true,
      notice: turnOff
        ? 'No podrá iniciar sesión ni usar su código QR para entrar. Si ahora está dentro del gimnasio, su entrada se cerrará. Podrás reactivar la cuenta cuando quieras.'
        : 'Podrá volver a iniciar sesión y usar su código QR para entrar.',
      submitLabel: turnOff ? 'Desactivar cuenta' : 'Reactivar cuenta',
      sections: [],
      onSubmit: async () => {
        const { res, data } = await apiFetch(`/api/users/${encodeURIComponent(u.id)}/status`, { method: 'PATCH', body: { activo: !turnOff } });
        if (res.ok && data.success) {
          const row = users.find((x) => String(x.id) === String(u.id));
          if (row && data.user) Object.assign(row, data.user);
          renderUsers();
          load();
          return { ok: true, message: data.message };
        }
        return { ok: false, message: data.message, errors: data.errors };
      },
    });
  }

  // ---------- Eliminar ----------
  function openDeleteModal(u) {
    openFormModal({
      title: `Eliminar a ${u.nombre}`,
      subtitle: `@${u.username}`,
      icon: 'trash',
      danger: true,
      notice: 'Se borrará la cuenta y todo su historial de accesos. Esta acción no se puede deshacer. Si solo quieres impedirle el acceso, desactívala en su lugar.',
      submitLabel: 'Eliminar definitivamente',
      sections: [{
        title: 'Confirmación', icon: 'alert',
        fields: [{
          name: 'confirmar', label: `Escribe ${u.username} para confirmar`, icon: 'at', required: true, span: true, maxlength: 64,
          placeholder: u.username,
          validate: (v) => (v.replace(/^@/, '').toLowerCase() === String(u.username).toLowerCase() ? '' : 'No coincide con el nombre de usuario'),
        }],
      }],
      onSubmit: async (values) => {
        const { res, data } = await apiFetch(`/api/users/${encodeURIComponent(u.id)}`, { method: 'DELETE', body: { confirmar: values.confirmar } });
        if (res.ok && data.success) {
          users = users.filter((x) => String(x.id) !== String(u.id));
          renderUsers();
          load();
          return { ok: true, message: data.message };
        }
        return { ok: false, message: data.message, errors: data.errors };
      },
    });
  }

  $('usersBody').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-status], [data-delete]');
    if (act) {
      const isStatus = act.hasAttribute('data-status');
      const id = isStatus ? act.dataset.status : act.dataset.delete;
      const u = users.find((x) => String(x.id) === String(id));
      if (u) (isStatus ? openStatusModal : openDeleteModal)(u);
      return;
    }

    const btn = e.target.closest('[data-edit]');
    if (!btn) return;
    setLoading(btn, true);
    try {
      const { res, data } = await apiFetch(`/api/users/${encodeURIComponent(btn.dataset.edit)}`);
      if (res.ok && data.success) openEditUser(data.user);
      else toast(data.message || 'No se pudo cargar el usuario', 'error');
    } catch {
      toast('Error de conexión con el servidor', 'error');
    } finally {
      setLoading(btn, false);
    }
  });

  // ---------- Entradas de hoy ----------
  function renderToday(data) {
    const entries = data.entradas || [];
    $('todayCount').textContent = `${entries.length} ${entries.length === 1 ? 'registro' : 'registros'}`;

    const closed = entries.filter((e) => e.salida_timestamp);
    const avg = closed.length
      ? closed.reduce((s, e) => s + durationBetween(e.entrada_timestamp, e.salida_timestamp), 0) / closed.length
      : 0;

    setStat('statToday', entries.length);
    $('statTodaySub').textContent = `${data.ya_salieron || 0} ya han salido`;
    $('statAvg').textContent = closed.length ? fmtDuration(avg) : '—';

    if (!entries.length) {
      $('todayBody').innerHTML = emptyRow(5, 'calendar', 'Sin entradas hoy', 'Las entradas aparecerán aquí en cuanto alguien escanee su código.');
      return;
    }

    $('todayBody').innerHTML = entries.map((e, i) => {
      const open = !e.salida_timestamp;
      return `
        <tr style="animation-delay:${Math.min(i, 15) * 25}ms">
          <td>${userCell(e.users)}</td>
          <td>${fmtTime(e.entrada_timestamp)}</td>
          <td>${open ? '—' : fmtTime(e.salida_timestamp)}</td>
          <td>${fmtDuration(durationBetween(e.entrada_timestamp, e.salida_timestamp))}</td>
          <td>${open
            ? '<span class="badge badge-success"><span class="dot live"></span>Dentro</span>'
            : '<span class="badge badge-info">Salió</span>'}</td>
        </tr>`;
    }).join('');
  }

  // ---------- Dentro ahora ----------
  function renderInside() {
    setStat('statInside', inside.length);
    $('insideBadge').innerHTML = `<span class="dot live"></span>${inside.length}`;

    if (!inside.length) {
      $('insideList').innerHTML = `<li style="border:0"><div class="empty" style="width:100%;padding:2rem 0">${icon('users', 34)}<span>No hay nadie en el gimnasio ahora mismo</span></div></li>`;
      return;
    }

    $('insideList').innerHTML = inside.map((e, i) => `
      <li style="animation-delay:${Math.min(i, 12) * 40}ms">
        <span class="avatar sm">${escapeHtml(initials(e.users?.nombre))}</span>
        <div class="meta"><b>${escapeHtml(e.users?.nombre || 'Usuario')}</b><small>Entró a las ${fmtTime(e.entrada_timestamp)}</small></div>
        <span class="time">${fmtDuration(durationBetween(e.entrada_timestamp))}</span>
      </li>`).join('');
  }

  function renderUpdated() {
    if (!lastUpdate) return;
    const secs = Math.round((Date.now() - lastUpdate) / 1000);
    $('updated').textContent = secs < 5 ? 'En directo · actualizado ahora' : `En directo · hace ${secs} s`;
  }

  // ---------- Carga de socios (paginada; búsqueda y filtro en el servidor) ----------
  function usersParams() {
    const params = new URLSearchParams({ page: usersPage, limit: USERS_LIMIT });
    const q = $('search').value.trim();
    const rol = $('roleFilter').value;
    if (q) params.set('q', q);
    if (rol) params.set('rol', rol);
    return params;
  }

  function applyUsers(data) {
    users = data.users || [];
    usersPage = data.page || 1;
    usersPages = data.pages || 0;
    usersStats = data.stats || usersStats;
    setStat('statUsers', usersStats.total);
    $('statUsersSub').textContent = `${usersStats.activos} activos`;
    renderUsers();
  }

  function showUsersError(status, data) {
    users = [];
    usersPages = 0;
    renderUsersPager();
    $('usersBody').innerHTML = status === 400
      ? emptyRow(7, 'search', 'Búsqueda no válida', 'Usa solo letras, números, espacios y los símbolos @ . _ + -')
      : emptyRow(7, 'alert', 'Error', escapeHtml(data.message || 'No se pudieron cargar los usuarios'));
  }

  async function loadUsers() {
    const mine = ++usersRequest;
    try {
      const { res, data } = await apiFetch(`/api/users?${usersParams()}`);
      if (mine !== usersRequest) return; // llegó una respuesta más nueva
      if (res.status === 403) { location.replace('/403'); return; }
      if (res.ok && data.success) applyUsers(data);
      else showUsersError(res.status, data);
    } catch {
      if (mine === usersRequest) toast('Error de conexión con el servidor', 'error');
    }
  }

  // ---------- Carga de datos ----------
  async function load() {
    const btn = $('refreshBtn');
    btn.disabled = true;
    btn.querySelector('svg').style.animation = 'spin .8s linear infinite';

    try {
      const usersMine = ++usersRequest;
      const [u, t, ins] = await Promise.all([
        apiFetch(`/api/users?${usersParams()}`),
        apiFetch('/api/entries/today'),
        apiFetch('/api/entries/inside'),
      ]);

      if ([u, t, ins].some((r) => r.res.status === 403)) {
        location.replace('/403');
        return;
      }

      if (usersMine !== usersRequest) {
        // mientras tanto se pidió otra búsqueda o página: esa ya ha pintado la tabla
      } else if (u.res.ok && u.data.success) {
        applyUsers(u.data);
      } else {
        showUsersError(u.res.status, u.data);
      }

      if (t.data.success) renderToday(t.data);
      else $('todayBody').innerHTML = emptyRow(5, 'alert', 'Error', escapeHtml(t.data.message || 'No se pudieron cargar las entradas'));

      if (ins.data.success) {
        inside = ins.data.usuarios_dentro || [];
        renderInside();
      }

      lastUpdate = Date.now();
      renderUpdated();
      firstLoad = false;
      setTimeout(() => document.body.classList.add('loaded'), 1000);
    } catch {
      toast('Error de conexión con el servidor', 'error');
      $('updated').textContent = 'Sin conexión';
    } finally {
      btn.disabled = false;
      btn.querySelector('svg').style.animation = '';
    }
  }

  const reloadUsersFromStart = () => { usersPage = 1; loadUsers(); };
  $('search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(reloadUsersFromStart, 350);
  });
  $('roleFilter').addEventListener('change', reloadUsersFromStart);
  $('usersPrev').addEventListener('click', () => { if (usersPage > 1) { usersPage--; loadUsers(); } });
  $('usersNext').addEventListener('click', () => { if (usersPage < usersPages) { usersPage++; loadUsers(); } });
  $('refreshBtn').addEventListener('click', async () => {
    await load();
    toast('Datos actualizados', 'success', 1800);
  });

  load();
  setInterval(load, REFRESH_MS);
  setInterval(renderUpdated, 1000);
})();

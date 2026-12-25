import { NextResponse } from 'next/server';
import { getRoleFlags, getStockContext, hasAnyStockRole, normalizeStockRole, recordTimelineEvent, STOCK_ROLES, stockRoute } from '@/lib/stock-workflow';
import { sql } from '@/lib/db';
import { getStockSchemaCapabilities } from '@/lib/stock-db-compat';
import { validateStockPassword } from '@/lib/password-policy';
import { normalizeIdentity } from '@/lib/auth-server';
import { auth as betterAuth } from '@/lib/auth';
import { getAuthDatabase } from '@/lib/auth-db';
import { hashPassword } from 'better-auth/crypto';
import { randomUUID } from 'node:crypto';

function normalizeDepartment(value, fallback = null) {
  const normalized = String(value || '').trim();
  return normalized || fallback;
}

function isExistingUserError(error) {
  const message = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toLowerCase();
  return (
    message.includes('already exists') ||
    message.includes('user_exists') ||
    message.includes('duplicate') ||
    code.includes('user_exists')
  );
}

async function ensureCredentialIdentity({ email, password, name, role }) {
  // Manager-created users log in without an email confirmation step.
  async function markEmailVerified() {
    await getAuthDatabase().db
      .updateTable('user')
      .set({ emailVerified: true, updatedAt: new Date() })
      .where('email', '=', email)
      .execute();
  }

  try {
    await betterAuth.api.createUser({
      body: {
        email,
        password,
        name: name || email,
        role,
      },
    });
    // Mark email as verified so the new user can log in without an email confirmation step.
    await markEmailVerified();
  } catch (error) {
    if (isExistingUserError(error)) {
      // Existing credential identity should also be verified for manager-created users.
      await markEmailVerified();
      return;
    }
    throw error;
  }
}

function extractErrorDetail(error) {
  if (!error) return '';
  const message = String(error?.message || '').trim();
  if (message) return message;
  const nestedMessage = String(error?.cause?.message || error?.body?.message || '').trim();
  if (nestedMessage) return nestedMessage;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error || '');
  }
}

async function resolveDivisionId(value) {
  const divisionName = String(value || '').trim();
  if (!divisionName) {
    return null;
  }

  const rows = await sql(
    `INSERT INTO stock_divisions (name)
     VALUES ($1)
     ON CONFLICT (tenant_id, name) DO UPDATE SET updated_at = NOW()
     RETURNING id`,
    [divisionName]
  );

  return rows[0]?.id || null;
}

async function resolveDivisionIds(names) {
  const unique = [...new Set(names.map((n) => String(n || '').trim()).filter(Boolean))];
  const ids = await Promise.all(unique.map(resolveDivisionId));
  return ids.filter((id) => id != null).map(Number);
}

async function resolveAndEnforceDivisions(body) {
  const hasDivisionsKey = Object.prototype.hasOwnProperty.call(body, 'divisions');
  const hasDivisionKey = Object.prototype.hasOwnProperty.call(body, 'division');

  let names = [];
  if (hasDivisionsKey) {
    names = Array.isArray(body.divisions) ? body.divisions : [body.divisions];
  } else if (hasDivisionKey) {
    names = body.division ? [body.division] : [];
  }

  // Always include Adhesive and Stone — both are their own division, but every
  // salesperson is allowed to sell them.
  names = ['Adhesive', 'Stone', ...names];

  return resolveDivisionIds(names);
}

// can_sell is written on its own rather than threaded through the INSERT/UPDATE
// column lists: those exist in two shapes each (with and without the external
// auth columns), and the capability probe lets a deploy land before the
// migration has run on production, where this is simply skipped.
async function applyCanSell(userId, canSellValue) {
  if (!userId || canSellValue === undefined) return;
  const schemaCaps = await getStockSchemaCapabilities();
  if (!schemaCaps.hasUserCanSell) return;
  await sql(
    `UPDATE stock_app_users SET can_sell = $2, updated_at = NOW() WHERE id = $1`,
    [userId, Boolean(canSellValue)]
  );

  // A seller with no divisions is offered in the dispatch dropdown and then
  // rejected on submit with salesperson_division_missing. Every route that
  // flags someone passes through here, so the floor goes here rather than in
  // each caller. Adhesive is the division every salesperson already carries.
  if (canSellValue) {
    await sql(
      `INSERT INTO stock_user_divisions (user_id, division_id)
       SELECT $1, d.id FROM stock_divisions d
       WHERE d.name = 'Adhesive'
         AND NOT EXISTS (SELECT 1 FROM stock_user_divisions ud WHERE ud.user_id = $1)
       ON CONFLICT (user_id, division_id) DO NOTHING`,
      [userId]
    );
  }
}

async function upsertUserDivisions(userId, divisionIds) {
  if (!divisionIds.length) return;
  // Delete existing and re-insert (clean replace)
  await sql(`DELETE FROM stock_user_divisions WHERE user_id = $1`, [userId]);
  for (const divId of divisionIds) {
    await sql(
      `INSERT INTO stock_user_divisions (user_id, division_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, division_id) DO NOTHING`,
      [userId, divId]
    );
  }
}

async function resolveDivisionIdFromPayload(body) {
  const rawDivisionId = body?.divisionId ?? body?.division_id ?? null;
  const divisionIdNumber = Number(rawDivisionId);
  if (Number.isFinite(divisionIdNumber) && divisionIdNumber > 0) {
    const rows = await sql(
      `SELECT id FROM stock_divisions WHERE id = $1 LIMIT 1`,
      [divisionIdNumber]
    );
    if (!rows[0]) {
      throw new Error('Invalid division id');
    }
    return rows[0].id;
  }

  const divisionName = normalizeDepartment(body?.division, null);
  if (!divisionName) {
    return null;
  }

  return resolveDivisionId(divisionName);
}

export const GET = stockRoute(async function GET(request) {
  const { appUser } = await getStockContext(request);

  if (!hasAnyStockRole(appUser, ['manager'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const users = await sql(
      `SELECT u.*,
         ARRAY_AGG(d.name ORDER BY d.name) FILTER (WHERE d.name IS NOT NULL) AS division_names,
         ARRAY_AGG(ud.division_id ORDER BY ud.division_id) FILTER (WHERE ud.division_id IS NOT NULL) AS division_ids
       FROM stock_app_users u
       LEFT JOIN stock_user_divisions ud ON ud.user_id = u.id
       LEFT JOIN stock_divisions d ON d.id = ud.division_id
       GROUP BY u.id
       ORDER BY u.created_at DESC`,
      []
    );

    const usersWithDivisionName = users.map((u) => ({
      ...u,
      division_name: Array.isArray(u.division_names) ? u.division_names.join(', ') : (u.division_names || ''),
    }));

    return NextResponse.json({ users: usersWithDivisionName });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to load users', detail: error.message }, { status: 500 });
  }
});

export const POST = stockRoute(async function POST(request) {
  const { session, appUser } = await getStockContext(request);

  if (!hasAnyStockRole(appUser, ['manager'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const normalizedRole = normalizeStockRole(body.role || 'stock_maintainer');
  const department = normalizeDepartment(body.department, normalizedRole === 'salesperson' ? 'Adhesive' : null);

  if (!STOCK_ROLES.includes(normalizedRole)) {
    return NextResponse.json({ error: 'Invalid role supplied' }, { status: 400 });
  }

  const roleFlags = getRoleFlags(normalizedRole);

  // Home branch. Optional everywhere: blank means "no fixed branch", and the
  // punch location is then resolved from GPS exactly as before. Same field name
  // as /api/stock/attendance/employees so both editors speak one language.
  const rawDefaultLocation = body.defaultLocationId;
  const defaultLocationId =
    rawDefaultLocation === undefined || rawDefaultLocation === null || rawDefaultLocation === ''
      ? null
      : Number(rawDefaultLocation);
  if (defaultLocationId !== null && (!Number.isInteger(defaultLocationId) || defaultLocationId <= 0)) {
    return NextResponse.json({ error: 'Invalid defaultLocationId' }, { status: 400 });
  }

  // Staff with no app login — loaders, drivers, helpers. They exist for
  // attendance and payroll only, so they get no better-auth credential and no
  // email, which means getStockContext can never match a session to them
  // (`NULL = 'x'` is never true). Kept in this route rather than a parallel
  // staff CRUD so there is exactly one employee directory.
  if (body.hasLogin === false) {
    const name = String(body.name || '').trim();
    const phone = String(body.phone || '').trim();
    if (!name) return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    if (!phone) return NextResponse.json({ error: 'Phone is required' }, { status: 400 });

    try {
      // A plain INSERT, not the ON CONFLICT (tenant_id, email) upsert the login path uses:
      // that conflict target cannot fire on a NULL email.
      const noLoginRows = await sql(
        `INSERT INTO stock_app_users
           (name, phone, role, department, status, salary, has_login, tracks_attendance, default_location_id, created_by)
         VALUES ($1, $2, $3, $4, 'active', $5, FALSE, TRUE, $6, $7)
         RETURNING *`,
        [
          name,
          phone,
          normalizedRole,
          department,
          body.salary === undefined || body.salary === null || body.salary === '' ? null : Number(body.salary),
          defaultLocationId,
          session.user.email || session.user.sub,
        ]
      );

      await recordTimelineEvent({
        eventType: 'user_created',
        entityType: 'stock_app_user',
        entityId: noLoginRows[0].id,
        summary: `${appUser.name} added ${name} as staff without a login`,
        userId: appUser.id,
      });

      return NextResponse.json({ user: noLoginRows[0] }, { status: 201 });
    } catch (error) {
      return NextResponse.json(
        { error: 'Failed to create staff record', detail: error.message },
        { status: 500 }
      );
    }
  }

  const passwordError = validateStockPassword(body.password);
  if (passwordError) {
    return NextResponse.json({ error: passwordError }, { status: 400 });
  }

  try {
    // Resolve divisions for anyone who sells (Adhesive always included). An
    // admin flagged to also sell needs these rows or their first dispatch is
    // rejected with salesperson_division_missing.
    let divisionIds = [];
    let primaryDivisionId = null;
    if (normalizedRole === 'salesperson' || body.canSell === true) {
      divisionIds = await resolveAndEnforceDivisions(body);
      // Primary division: first non-Adhesive, or Adhesive if only one
      const adhesiveRows = await sql(`SELECT id FROM stock_divisions WHERE name = 'Adhesive' LIMIT 1`, []);
      const adhesiveId = adhesiveRows[0]?.id ? Number(adhesiveRows[0].id) : null;
      primaryDivisionId = divisionIds.find((id) => id !== adhesiveId) ?? divisionIds[0] ?? null;
    } else {
      primaryDivisionId = await resolveDivisionIdFromPayload(body);
    }

    const autoApprovedStatus = 'active';
    const autoApprovedCanViewDashboard = true;

    const normalizedEmail = String(body.email || '').trim().toLowerCase();
    if (!normalizedEmail) {
      return NextResponse.json({ error: 'Email is required' }, { status: 400 });
    }

    const externalAuthId = String(
      body.externalAuthId ||
      body.external_auth_id ||
      normalizedEmail
    ).trim();

    await ensureCredentialIdentity({
      email: normalizedEmail,
      password: String(body.password || ''),
      name: String(body.name || '').trim(),
      role: roleFlags.role,
    });

    const identity = normalizeIdentity({
      sub: externalAuthId || null,
      email: normalizedEmail,
      name: body.name || null,
      phone_number: body.phone || null,
      auth_provider: 'better-auth',
    });

    const rows = await sql(
        `INSERT INTO stock_app_users (
          auth0_sub,
          name,
          phone,
          email,
          role,
          department,
          division_id,
          status,
          can_manage_users,
          can_approve_changes,
          can_view_dashboard,
          default_location_id,
          created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        ON CONFLICT (tenant_id, email) DO UPDATE SET
          auth0_sub = EXCLUDED.auth0_sub,
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          role = EXCLUDED.role,
          department = COALESCE(EXCLUDED.department, stock_app_users.department),
          division_id = COALESCE(EXCLUDED.division_id, stock_app_users.division_id),
          status = EXCLUDED.status,
          can_manage_users = EXCLUDED.can_manage_users,
          can_approve_changes = EXCLUDED.can_approve_changes,
          can_view_dashboard = EXCLUDED.can_view_dashboard,
          default_location_id = COALESCE(EXCLUDED.default_location_id, stock_app_users.default_location_id),
          updated_at = NOW()
        RETURNING *`,
        [
          identity.externalAuthId,
          body.name,
          body.phone,
          body.email || null,
          roleFlags.role,
          department,
          primaryDivisionId,
          autoApprovedStatus,
          roleFlags.canManageUsers,
          roleFlags.canApproveChanges,
          autoApprovedCanViewDashboard,
          defaultLocationId,
          session.user.email,
        ]
    );

    const savedUser = rows[0];

    // Upsert junction table for a seller's divisions
    if (divisionIds.length) {
      await upsertUserDivisions(savedUser.id, divisionIds);
    }

    if (body.canSell === true) {
      await applyCanSell(savedUser.id, true);
      savedUser.can_sell = true;
    }

    await recordTimelineEvent({
      eventType: 'user_created',
      entityType: 'user',
      entityId: savedUser.id,
      summary: `User ${savedUser.name} saved`,
      details: savedUser,
      userId: appUser?.id || null,
    });

    return NextResponse.json({ user: savedUser }, { status: 201 });
  } catch (error) {
    const errorDetail = extractErrorDetail(error);
    console.error('Failed to save user:', errorDetail || error);

    if (String(errorDetail || '').toLowerCase().includes('invalid division id')) {
      return NextResponse.json({ error: 'Invalid division selected' }, { status: 400 });
    }

    if (String(errorDetail || '').includes('stock_app_users_role_check')) {
      return NextResponse.json(
        {
          error: 'Role constraint is not updated for salesperson yet. Run: npm run db:migrate-salesperson-role',
          detail: errorDetail,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({ error: 'Failed to save user', detail: errorDetail }, { status: 500 });
  }
});

export const PATCH = stockRoute(async function PATCH(request) {
  const { appUser } = await getStockContext(request);

  if (!hasAnyStockRole(appUser, ['manager'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  // With one manager, locking yourself out would leave nobody to undo it.
  if (Number(body.id) === Number(appUser.id)
    && ((body.status && body.status !== 'active') || body.canViewDashboard === false || (body.role && normalizeStockRole(body.role) !== 'manager'))) {
    return NextResponse.json({ error: 'You cannot suspend yourself or change your own role. Ask another manager.' }, { status: 400 });
  }
  const hasRoleInPayload = Object.prototype.hasOwnProperty.call(body, 'role');
  const normalizedRole = hasRoleInPayload ? normalizeStockRole(body.role) : null;
  const roleFlags = hasRoleInPayload ? getRoleFlags(body.role) : null;
  const hasCanManageUsersInPayload = Object.prototype.hasOwnProperty.call(body, 'canManageUsers');
  const hasCanApproveChangesInPayload = Object.prototype.hasOwnProperty.call(body, 'canApproveChanges');
  const hasCanViewDashboardInPayload = Object.prototype.hasOwnProperty.call(body, 'canViewDashboard');
  const hasDepartmentInPayload = Object.prototype.hasOwnProperty.call(body, 'department');
  const hasDivisionsInPayload = Object.prototype.hasOwnProperty.call(body, 'divisions');
  const hasDivisionInPayload = Object.prototype.hasOwnProperty.call(body, 'division');
  const hasSalaryInPayload = Object.prototype.hasOwnProperty.call(body, 'salary');
  const hasSalesGoalInPayload = Object.prototype.hasOwnProperty.call(body, 'monthlySalesGoal');
  const hasDefaultLocationInPayload = Object.prototype.hasOwnProperty.call(body, 'defaultLocationId');
  // Clearing the home branch back to "none" has to be possible, and COALESCE
  // cannot express that — COALESCE(NULL, col) keeps the old value. So this one
  // column is written through an explicit presence flag instead.
  const nextDefaultLocationId =
    body.defaultLocationId === null || body.defaultLocationId === '' || body.defaultLocationId === undefined
      ? null
      : Number(body.defaultLocationId);
  if (
    hasDefaultLocationInPayload &&
    nextDefaultLocationId !== null &&
    (!Number.isInteger(nextDefaultLocationId) || nextDefaultLocationId <= 0)
  ) {
    return NextResponse.json({ error: 'Invalid defaultLocationId' }, { status: 400 });
  }
  const department = hasDepartmentInPayload
    ? normalizeDepartment(body.department, normalizedRole === 'salesperson' ? 'Adhesive' : null)
    : null;

  try {
    let divisionId = null;
    let divisionIds = null;

    if (hasDivisionsInPayload || hasDivisionInPayload) {
      divisionIds = await resolveAndEnforceDivisions(body);
      // Sync primary division_id: first non-Adhesive, or Adhesive fallback
      const adhesiveRows = await sql(`SELECT id FROM stock_divisions WHERE name = 'Adhesive' LIMIT 1`, []);
      const adhesiveId = adhesiveRows[0]?.id ? Number(adhesiveRows[0].id) : null;
      divisionId = divisionIds.find((id) => id !== adhesiveId) ?? divisionIds[0] ?? null;
    } else if (hasDepartmentInPayload && department) {
      divisionId = await resolveDivisionId(department);
    }

    const rows = await sql(
      `UPDATE stock_app_users
       SET name = COALESCE($1, name),
           phone = COALESCE($2, phone),
           email = COALESCE($3, email),
           role = COALESCE($4, role),
           status = COALESCE($5, status),
           can_manage_users = COALESCE($6, can_manage_users),
           can_approve_changes = COALESCE($7, can_approve_changes),
           can_view_dashboard = COALESCE($8, can_view_dashboard),
           department = COALESCE($9, department),
           division_id = COALESCE($10, division_id),
           salary = COALESCE($12, salary),
           monthly_sales_goal = COALESCE($13, monthly_sales_goal),
           default_location_id = CASE WHEN $14 THEN $15 ELSE default_location_id END,
           updated_at = NOW()
       WHERE id = $11
       RETURNING *`,
      [
        body.name || null,
        body.phone || null,
        body.email || null,
        normalizedRole,
        body.status || null,
        hasCanManageUsersInPayload ? body.canManageUsers : (hasRoleInPayload ? roleFlags.canManageUsers : null),
        hasCanApproveChangesInPayload ? body.canApproveChanges : (hasRoleInPayload ? roleFlags.canApproveChanges : null),
        hasCanViewDashboardInPayload ? body.canViewDashboard : (hasRoleInPayload ? roleFlags.canViewDashboard : null),
        department,
        divisionId,
        body.id,
        hasSalaryInPayload ? (body.salary != null ? Number(body.salary) : null) : null,
        hasSalesGoalInPayload ? (body.monthlySalesGoal != null ? Number(body.monthlySalesGoal) : null) : null,
        hasDefaultLocationInPayload,
        hasDefaultLocationInPayload ? nextDefaultLocationId : null,
      ]
    );

    const updatedUser = rows[0];

    // Replace junction table divisions when payload includes divisions
    if (divisionIds !== null && updatedUser) {
      await upsertUserDivisions(updatedUser.id, divisionIds);
    }

    if (updatedUser && Object.prototype.hasOwnProperty.call(body, 'canSell')) {
      await applyCanSell(updatedUser.id, body.canSell);
      updatedUser.can_sell = Boolean(body.canSell);
    }

    // Attach division_names for response
    if (updatedUser) {
      const divRows = await sql(
        `SELECT d.name FROM stock_user_divisions ud
         JOIN stock_divisions d ON d.id = ud.division_id
         WHERE ud.user_id = $1 ORDER BY d.name`,
        [updatedUser.id]
      );
      updatedUser.division_names = divRows.map((r) => r.name);
      updatedUser.division_name = updatedUser.division_names.join(', ');
    }

    return NextResponse.json({ user: updatedUser });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to update user', detail: error.message }, { status: 500 });
  }
});

// Give a login to someone who is already on the staff list without one. The
// login goes on their existing row: POST would add a second person and leave
// their attendance, finger and salary on the first.
//
// The auth rows are written with sql(), inside this request's transaction, so a
// failure leaves neither a login without a staff row nor the reverse.
export const PUT = stockRoute(async function PUT(request) {
  const { appUser } = await getStockContext(request);

  if (!hasAnyStockRole(appUser, ['manager'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const id = Number(body.id);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }
  // validateStockPassword passes an empty password, so that is checked here.
  const passwordError = password ? validateStockPassword(password) : 'Password is required.';
  if (passwordError) {
    return NextResponse.json({ error: passwordError }, { status: 400 });
  }
  if (!STOCK_ROLES.includes(body.role)) {
    return NextResponse.json({ error: 'Invalid role supplied' }, { status: 400 });
  }
  const roleFlags = getRoleFlags(body.role);

  try {
    const [person] = await sql(
      'SELECT id, name, status, has_login FROM stock_app_users WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (!person) return NextResponse.json({ error: 'User not found' }, { status: 404 });
    if (person.has_login) {
      return NextResponse.json({ error: 'This person already has a login.' }, { status: 409 });
    }
    if (person.status !== 'active') {
      return NextResponse.json({ error: 'Restore this person before giving them a login.' }, { status: 409 });
    }

    // Never attach to an account that exists: that would hand its owner this
    // person's record. my_tenants() also sees staff rows of other companies,
    // which RLS hides and which a verified email would otherwise open.
    const [taken] = await sql(
      `SELECT 1 FROM "user" WHERE lower(email) = $1
       UNION ALL SELECT 1 FROM stock_app_users WHERE lower(email) = $1
       UNION ALL SELECT 1 FROM my_tenants('', $1, TRUE)
       LIMIT 1`,
      [email]
    );
    if (taken) {
      return NextResponse.json({ error: 'Someone already uses this email. Enter a different one.' }, { status: 409 });
    }

    // Better Auth 1.7 accepts a password login only when accountId is the user id.
    const authId = randomUUID();
    await sql(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, TRUE, NOW(), NOW())`,
      [authId, person.name, email]
    );
    await sql(
      `INSERT INTO account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
       VALUES ($1, $2, 'credential', $2, $3, NOW(), NOW())`,
      [randomUUID(), authId, await hashPassword(password)]
    );

    const [saved] = await sql(
      `UPDATE stock_app_users
       SET auth0_sub = $2, email = $3, role = $4, has_login = TRUE,
           can_manage_users = $5, can_approve_changes = $6, can_view_dashboard = TRUE,
           department = COALESCE(department, $7),
           updated_at = NOW()
       WHERE id = $1
       RETURNING id, email, role, department, has_login, can_manage_users, can_approve_changes, can_view_dashboard`,
      [id, authId, email, roleFlags.role, roleFlags.canManageUsers, roleFlags.canApproveChanges,
        roleFlags.role === 'salesperson' ? 'Adhesive' : null]
    );

    // A salesperson with no divisions is rejected on their first dispatch.
    if (roleFlags.role === 'salesperson') {
      const [division] = await sql('SELECT 1 FROM stock_user_divisions WHERE user_id = $1 LIMIT 1', [id]);
      if (!division) await upsertUserDivisions(id, await resolveAndEnforceDivisions({}));
    }

    await recordTimelineEvent({
      // The database allows a fixed list of event types; this is the nearest one.
      eventType: 'user_created',
      entityType: 'stock_app_user',
      entityId: id,
      summary: `${appUser.name} gave ${person.name} a login (${roleFlags.role})`,
      userId: appUser.id,
    });

    return NextResponse.json({ user: saved });
  } catch (error) {
    console.error('Failed to give login:', error?.message || error);
    if (error?.code === '23505') {
      return NextResponse.json({ error: 'Someone already uses this email. Enter a different one.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Could not create the login. Nothing was changed.' }, { status: 500 });
  }
});

export const DELETE = stockRoute(async function DELETE(request) {
  const { appUser } = await getStockContext(request);

  if (!hasAnyStockRole(appUser, ['manager'])) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');

  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }

  try {
    const rows = await sql(
      `UPDATE stock_app_users
       SET status = 'inactive',
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id]
    );

    return NextResponse.json({ user: rows[0] });
  } catch (error) {
    return NextResponse.json({ error: 'Failed to remove user', detail: error.message }, { status: 500 });
  }
});

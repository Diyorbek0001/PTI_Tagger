import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createQuickCommand, deleteQuickCommand, getQuickCommand, listQuickCommands, updateQuickCommand } from '@/services/quick-commands';
import { requireWebRole } from '@/services/web-users';
import { canAccessCompany } from '@/services/company-access';

const fields = { command: z.string().trim().min(1).max(40), text: z.string().trim().min(1).max(2000) };
const createSchema = z.object({ company: z.string().trim().min(1).max(120), ...fields });
const updateSchema = z.object({ id: z.string().uuid(), ...fields });
const noEditAccess = () => NextResponse.json({ error: 'You do not have edit access to that company.' }, { status: 403 });
const failure = (error: unknown) => NextResponse.json({ error: error instanceof z.ZodError ? 'Enter a command and a text of up to 2000 characters.' : error instanceof Error ? error.message : 'Unable to save the command.' }, { status: 400 });

export async function GET(request: Request) {
  const auth = await requireWebRole(request, ['ADMIN', 'SUPERADMIN']);
  if ('response' in auth) return auth.response;
  const company = new URL(request.url).searchParams.get('company') || '';
  if (!company || !await canAccessCompany(auth.user.id, auth.user.role, company, 'view')) return NextResponse.json({ error: 'You do not have access to that company.' }, { status: 403 });
  return NextResponse.json({ commands: await listQuickCommands(company) });
}

export async function POST(request: Request) {
  try {
    const auth = await requireWebRole(request, ['ADMIN', 'SUPERADMIN']);
    if ('response' in auth) return auth.response;
    const input = createSchema.parse(await request.json());
    if (!await canAccessCompany(auth.user.id, auth.user.role, input.company, 'edit')) return noEditAccess();
    const command = await createQuickCommand(input, { id: auth.user.id, displayName: auth.user.display_name });
    return NextResponse.json({ command }, { status: 201 });
  } catch (error) { return failure(error); }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireWebRole(request, ['ADMIN', 'SUPERADMIN']);
    if ('response' in auth) return auth.response;
    const input = updateSchema.parse(await request.json());
    const existing = await getQuickCommand(input.id);
    if (!existing) return NextResponse.json({ error: 'That command no longer exists.' }, { status: 404 });
    if (!await canAccessCompany(auth.user.id, auth.user.role, existing.company_name, 'edit')) return noEditAccess();
    const command = await updateQuickCommand(input.id, input, { id: auth.user.id, displayName: auth.user.display_name });
    return NextResponse.json({ command });
  } catch (error) { return failure(error); }
}

export async function DELETE(request: Request) {
  try {
    const auth = await requireWebRole(request, ['ADMIN', 'SUPERADMIN']);
    if ('response' in auth) return auth.response;
    const id = z.string().uuid().parse(new URL(request.url).searchParams.get('id'));
    const existing = await getQuickCommand(id);
    if (!existing) return NextResponse.json({ ok: true });
    if (!await canAccessCompany(auth.user.id, auth.user.role, existing.company_name, 'edit')) return noEditAccess();
    await deleteQuickCommand(id, { id: auth.user.id, displayName: auth.user.display_name });
    return NextResponse.json({ ok: true });
  } catch (error) { return failure(error); }
}

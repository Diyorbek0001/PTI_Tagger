'use client';
import { useEffect, useState } from 'react';
import { useCurrentUser } from '@/lib/use-current-user';

type Settings = { pti_cycle_days: number; auto_reminder_time: string };

export function SettingsPage() {
  const user=useCurrentUser();
  const [settings, setSettings] = useState<Settings>({ pti_cycle_days: 7, auto_reminder_time: '09:00' });
  const [companies, setCompanies] = useState<Company[]>([]), [company, setCompany] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false);
  useEffect(() => { void fetch('/api/companies').then(async response => { const body = await response.json(); if (response.ok && body.companies?.length) { setCompanies(body.companies); setCompany(body.companies[0].name); } else setError(body.error || 'Unable to load companies.'); }); }, []);
  useEffect(() => { if (!company) return; void fetch(`/api/reminder-settings?company=${encodeURIComponent(company)}`).then(async response => { const body = await response.json(); if (response.ok) setSettings({ ...body }); else setError(body.error || 'Unable to load settings.'); }); }, [company]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setSaved(false);
    try {
      const response = await fetch('/api/reminder-settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ company, ptiCycleDays: settings.pti_cycle_days, reminderTime: settings.auto_reminder_time.slice(0,5) }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error || 'Unable to save settings.');
      setSaved(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save settings.'); }
    finally { setBusy(false); }
  };
  return <>
    <header className="mb-8"><p className="text-sm font-semibold text-blue-400">Fleet configuration</p><h1 className="text-3xl font-bold text-white">Settings</h1><p className="mt-2 text-slate-400">Control the PTI cycle and daily reminder time for each company.</p></header>
    <form onSubmit={save} className="space-y-5">
      <section className="rounded-xl border border-slate-800 bg-[#15191f] p-5 sm:p-6"><label className="text-sm font-medium text-slate-300">Company<select value={company} onChange={event=>setCompany(event.target.value)} className="mt-2 block w-full max-w-md rounded-lg border border-slate-700 bg-[#0f1216] px-3 py-2 text-white">{companies.map(item=><option key={item.name} value={item.name}>{item.name}</option>)}</select><span className="mt-1 block text-xs text-slate-500">These settings apply only to the selected company.</span></label></section>
      <section className="rounded-xl border border-slate-800 bg-[#15191f] p-5 sm:p-6"><h2 className="text-xl font-semibold">PTI submission cycle</h2><p className="mt-1 text-sm text-slate-400">After a driver submits a PTI, the next PTI becomes due after this many days.</p><div className="mt-5 max-w-sm"><label className="text-sm font-medium text-slate-300">Cycle length (days)<input type="number" min="1" max="31" required value={settings.pti_cycle_days} onChange={event => setSettings(value => ({ ...value, pti_cycle_days: Number(event.target.value) }))} className="mt-2 w-full rounded-lg border border-slate-700 bg-[#0f1216] px-3 py-2 text-white"/><span className="mt-1 block text-xs text-slate-500">1–31 days. Drivers without a PTI are eligible immediately.</span></label></div></section>
      <section className="rounded-xl border border-slate-800 bg-[#15191f] p-5 sm:p-6"><h2 className="text-xl font-semibold">Daily reminder time</h2><p className="mt-1 text-sm text-slate-400">Auto-send reminders are sent once per day at this time in the New York timezone while a driver’s PTI is due.</p><label className="mt-5 block max-w-sm text-sm font-medium text-slate-300">Reminder time (New York)<input type="time" required value={settings.auto_reminder_time.slice(0,5)} onChange={event => setSettings(value => ({ ...value, auto_reminder_time: event.target.value }))} className="mt-2 w-full rounded-lg border border-slate-700 bg-[#0f1216] px-3 py-2 text-white"/><span className="mt-1 block text-xs text-slate-500">Daily by default. The time follows America/New_York.</span></label></section>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}{saved && <p role="status" className="text-sm text-emerald-300">Settings saved.</p>}
      <button disabled={busy} className="rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50">{busy ? 'Saving…' : 'Save settings'}</button>
    </form>
    {company&&<QuickCommands company={company}/>}
    {user?.role==='SUPERADMIN'&&<CompanySettings/>}
  </>;
}

type Company={name:string;is_active:boolean};
function CompanySettings(){
  const [companies,setCompanies]=useState<Company[]>([]),[name,setName]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const load=async()=>{const response=await fetch('/api/companies?includeInactive=true');const body=await response.json();if(response.ok)setCompanies(body.companies);else setNotice(body.error||'Unable to load companies.')};
  useEffect(()=>{void load()},[]);
  const add=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setNotice('');const response=await fetch('/api/companies',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name})});const body=await response.json();setBusy(false);if(!response.ok){setNotice(body.error);return}setName('');setNotice(`Company ${body.company.name} added.`);await load()};
  const rename=async(company:Company)=>{const next=prompt('New company name',company.name)?.trim();if(!next||next===company.name)return;setBusy(true);const response=await fetch('/api/companies',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({oldName:company.name,name:next})});const body=await response.json();setBusy(false);setNotice(response.ok?`Renamed to ${body.company.name}. Existing units were updated.`:body.error);if(response.ok)await load()};
  const toggle=async(company:Company)=>{const action=company.is_active?'deactivate':'reactivate';if(company.is_active&&!confirm(`Deactivate ${company.name}? Existing records will be retained, but this company won't be selectable for new units.`))return;setBusy(true);const response=await fetch('/api/companies',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({oldName:company.name,isActive:!company.is_active})});const body=await response.json();setBusy(false);setNotice(response.ok?`${company.name} ${action}d.`:body.error);if(response.ok)await load()};
  return <section className="mt-8 rounded-xl border border-slate-800 bg-[#15191f] p-5 sm:p-6"><div><p className="text-sm font-semibold text-purple-300">Superadmin only</p><h2 className="mt-1 text-xl font-semibold">Company options</h2><p className="mt-1 text-sm text-slate-400">Manage the company list used when adding units. Existing companies were imported; deactivation preserves historical records.</p></div><form onSubmit={add} className="mt-5 flex max-w-xl gap-3"><input required maxLength={120} value={name} onChange={event=>setName(event.target.value)} placeholder="New company name" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-[#0f1216] px-3 py-2 text-white"/><button disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white disabled:opacity-50">Add</button></form>{notice&&<p className="mt-3 text-sm text-slate-300" role="status">{notice}</p>}<div className="mt-5 divide-y divide-slate-800">{companies.map(company=><div key={company.name} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium text-slate-100">{company.name}</p><p className={`text-xs ${company.is_active?'text-emerald-400':'text-slate-500'}`}>{company.is_active?'Active':'Inactive'}</p></div><div className="flex gap-2"><button disabled={busy} onClick={()=>void rename(company)} className="rounded border border-slate-700 px-3 py-1.5 text-sm text-slate-300 disabled:opacity-50">Rename</button><button disabled={busy} onClick={()=>void toggle(company)} className="rounded border border-slate-700 px-3 py-1.5 text-sm text-slate-300 disabled:opacity-50">{company.is_active?'Deactivate':'Reactivate'}</button></div></div>)}</div></section>
}

type QuickCommand={id:string;command:string;response_text:string;updated_by:string};
const inputClass='mt-2 w-full rounded-lg border border-slate-700 bg-[#0f1216] px-3 py-2 text-white';
function QuickCommands({company}:{company:string}){
  const [commands,setCommands]=useState<QuickCommand[]>([]),[editingId,setEditingId]=useState<string|null>(null);
  const [command,setCommand]=useState(''),[text,setText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const reset=()=>{setEditingId(null);setCommand('');setText('')};
  useEffect(()=>{
    let current=true;
    setEditingId(null);setCommand('');setText('');setError('');setNotice('');setCommands([]);
    void fetch(`/api/quick-commands?company=${encodeURIComponent(company)}`).then(async response=>{const body=await response.json();if(!current)return;if(response.ok)setCommands(body.commands);else setError(body.error||'Unable to load commands.')}).catch(()=>{if(current)setError('Unable to load commands.')});
    return()=>{current=false};
  },[company]);
  const save=async(event:React.FormEvent)=>{
    event.preventDefault();setBusy(true);setError('');setNotice('');
    try{
      const response=await fetch('/api/quick-commands',{method:editingId?'PATCH':'POST',headers:{'content-type':'application/json'},body:JSON.stringify(editingId?{id:editingId,command,text}:{company,command,text})});
      const body=await response.json();if(!response.ok)throw new Error(body.error||'Unable to save the command.');
      const saved=body.command as QuickCommand;
      setCommands(list=>[...list.filter(item=>item.id!==saved.id),saved].sort((a,b)=>a.command.localeCompare(b.command)));
      setNotice(`/${saved.command} saved.`);reset();
    }catch(cause){setError(cause instanceof Error?cause.message:'Unable to save the command.')}
    finally{setBusy(false)}
  };
  const remove=async(item:QuickCommand)=>{
    if(!confirm(`Delete /${item.command}? The bot will stop answering it.`))return;
    setBusy(true);setError('');setNotice('');
    try{
      const response=await fetch(`/api/quick-commands?id=${encodeURIComponent(item.id)}`,{method:'DELETE'});
      const body=await response.json();if(!response.ok)throw new Error(body.error||'Unable to delete the command.');
      setCommands(list=>list.filter(entry=>entry.id!==item.id));if(editingId===item.id)reset();setNotice(`/${item.command} deleted.`);
    }catch(cause){setError(cause instanceof Error?cause.message:'Unable to delete the command.')}
    finally{setBusy(false)}
  };
  const edit=(item:QuickCommand)=>{setEditingId(item.id);setCommand(`/${item.command}`);setText(item.response_text);setError('');setNotice('')};
  return <section className="mt-8 rounded-xl border border-slate-800 bg-[#15191f] p-5 sm:p-6">
    <h2 className="text-xl font-semibold">Group commands</h2>
    <p className="mt-1 text-sm text-slate-400">When someone types one of these commands in a Telegram group, the bot posts the saved text. Use it to tag a whole team at once, for example <span className="font-mono text-slate-300">/fleet</span> with the team’s @usernames.</p>
    <form onSubmit={save} className="mt-5 space-y-4">
      <label className="block max-w-sm text-sm font-medium text-slate-300">Command<input required maxLength={33} value={command} onChange={event=>setCommand(event.target.value)} placeholder="/fleet" className={`${inputClass} font-mono`}/><span className="mt-1 block text-xs text-slate-500">Letters, numbers and underscores only.</span></label>
      <label className="block text-sm font-medium text-slate-300">Text the bot sends<textarea required maxLength={2000} rows={4} value={text} onChange={event=>setText(event.target.value)} placeholder="@fleetmember1 @fleetmember2 @fleetmember3" className={inputClass}/><span className="mt-1 block text-xs text-slate-500">Up to 2000 characters. Telegram notifies each @username that is in the group; lists longer than 5 usernames are sent as several messages so everyone is notified.</span></label>
      <div className="flex gap-3"><button disabled={busy} className="rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50">{busy?'Saving…':editingId?'Save changes':'Add command'}</button>{editingId&&<button type="button" disabled={busy} onClick={reset} className="rounded-lg border border-slate-700 px-5 py-2.5 text-slate-300 disabled:opacity-50">Cancel</button>}</div>
    </form>
    {error&&<p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}{notice&&<p role="status" className="mt-3 text-sm text-emerald-300">{notice}</p>}
    <div className="mt-5 divide-y divide-slate-800">{commands.length?commands.map(item=><div key={item.id} className="flex flex-wrap items-start justify-between gap-3 py-3"><div className="min-w-0 flex-1"><p className="font-mono font-medium text-slate-100">/{item.command}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-400">{item.response_text}</p></div><div className="flex gap-2"><button type="button" disabled={busy} onClick={()=>edit(item)} className="rounded border border-slate-700 px-3 py-1.5 text-sm text-slate-300 disabled:opacity-50">Edit</button><button type="button" disabled={busy} onClick={()=>void remove(item)} className="rounded border border-slate-700 px-3 py-1.5 text-sm text-red-300 disabled:opacity-50">Delete</button></div></div>):<p className="py-3 text-sm text-slate-500">No commands yet for this company.</p>}</div>
  </section>;
}

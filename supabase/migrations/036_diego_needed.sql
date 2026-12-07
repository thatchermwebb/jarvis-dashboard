-- "Diego Needed" owner tag. Lets any client — in any stage — be pulled onto
-- Diego's call list, overriding the default stage routing (active clients
-- normally route to Trepp). Nullable boolean so existing clients are unaffected.
alter table clients
  add column if not exists diego_needed boolean not null default false;

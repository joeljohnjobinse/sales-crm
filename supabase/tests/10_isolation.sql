\set ON_ERROR_STOP on
-- users: 1 admin A, 2 rep A, 3 rep A, 4 admin B
insert into auth.users (id,email) select ('00000000-0000-0000-0000-00000000000'||i)::uuid, i||'@x.test' from generate_series(1,4) i;

create function public.expect(label text, q text, want bigint) returns void language plpgsql as $$
declare n bigint;
begin
  execute q; get diagnostics n = row_count;
  if n <> want then raise exception 'FAIL %: got %, want %', label, n, want; end if;
  raise notice 'ok %', label;
end $$;
create function public.denied(label text, q text) returns void language plpgsql as $$
begin
  begin execute q;
  exception when insufficient_privilege or foreign_key_violation or raise_exception then
    raise notice 'ok %', label; return;
  end;
  raise exception 'FAIL %: statement was allowed', label;
end $$;
create function public.login(i int) returns void language sql as
  $$ select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000'||i,false) $$;

set role authenticated;
select login(1); select create_organisation('A') as a \gset
select login(4); select create_organisation('B') as b \gset
reset role;
insert into organisation_members (organisation_id,user_id) values
 (:'a','00000000-0000-0000-0000-000000000002'),(:'a','00000000-0000-0000-0000-000000000003');
select set_config('t.a', :'a', false), set_config('t.b', :'b', false);
set role authenticated;

select login(2);
insert into companies (id,organisation_id,name,owner_id) values
 ('10000000-0000-0000-0000-000000000001',:'a','ABC','00000000-0000-0000-0000-000000000002');
insert into contacts (organisation_id,first_name,email,owner_id) values
 (:'a','John','John@ABC.test','00000000-0000-0000-0000-000000000002');
select expect('owner reads own company','select * from companies',1);

select login(3);
select expect('other rep sees nothing','select * from companies',0);
select expect('other rep cannot update','update companies set name=''x''',0);
select expect('duplicate still flagged org-wide',format('select * from find_duplicate_contacts(%L,''john@abc.test'',null)',current_setting('t.a')),1);
select denied('rep cannot link to hidden company',format('insert into tasks (organisation_id,company_id,title,assigned_to) values (%L,''10000000-0000-0000-0000-000000000001'',''t'',auth.uid())',current_setting('t.a')));

select login(4);
select expect('other org sees nothing','select * from companies',0);
select expect('other org gets no duplicates',format('select * from find_duplicate_contacts(%L,''john@abc.test'',null)',current_setting('t.a')),0);
select denied('cannot insert into other org',format('insert into companies (organisation_id,name,owner_id) values (%L,''x'',auth.uid())',current_setting('t.a')));
select denied('cross-org link blocked',format('insert into contacts (organisation_id,company_id,first_name,owner_id) values (%L,''10000000-0000-0000-0000-000000000001'',''x'',auth.uid())',current_setting('t.b')));
select denied('cannot self-join an org',format('insert into organisation_members (organisation_id,user_id) values (%L,auth.uid())',current_setting('t.a')));

select login(1);
select expect('admin sees org companies','select * from companies',1);
insert into activities (organisation_id,company_id,type,description) values (:'a','10000000-0000-0000-0000-000000000001','note','manager note');
select login(2);
select expect('owner sees manager note on own company','select * from activities',1);

set role anon;
select denied('anon cannot read','select * from companies');

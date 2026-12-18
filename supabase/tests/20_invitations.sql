reset role;
insert into auth.users (id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000005','5@x.test',now()),
 ('00000000-0000-0000-0000-000000000006','6@x.test',now());
set role authenticated;
select login(2);
select denied('rep cannot invite',format('select create_invitation(%L,''5@x.test'')',current_setting('t.a')));
select login(1);
select create_invitation(:'a','5@x.test') as old \gset
select create_invitation(:'a',' 5@X.test ') as tok \gset
select login(6);
select denied('wrong email cannot accept',format('select accept_invitation(%L)',:'tok'));
select login(5);
select denied('replaced token rejected',format('select accept_invitation(%L)',:'old'));
select expect('invitee accepts',format('select accept_invitation(%L)',:'tok'),1);
select denied('token is single use',format('select accept_invitation(%L)',:'tok'));
select expect('new rep sees no one else''s companies','select * from companies',0);

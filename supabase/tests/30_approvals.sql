reset role;
insert into auth.users (id,email) values
 ('00000000-0000-0000-0000-000000000007','7@x.test'),('00000000-0000-0000-0000-000000000008','8@x.test');
insert into organisation_members (organisation_id,user_id,role) values
 (:'a','00000000-0000-0000-0000-000000000007','manager'),(:'a','00000000-0000-0000-0000-000000000008','manager');
set role authenticated;
select login(1);
insert into teams (organisation_id,name,manager_id) values (:'a','North','00000000-0000-0000-0000-000000000007') returning id as team \gset
select expect('admin assigns group',format('update organisation_members set team_id=%L where user_id=''00000000-0000-0000-0000-000000000002''',:'team'),1);
select login(2);
insert into companies (id,organisation_id,name,owner_id,approval_status) values
 ('10000000-0000-0000-0000-000000000002',:'a','New Co',auth.uid(),'approved');
select expect('rep entry starts pending','select * from companies where name=''New Co'' and approval_status=''pending''',1);
select denied('rep cannot self-approve','update companies set approval_status=''approved'' where name=''New Co''');
select login(8);
select expect('other group manager sees nothing pending','select * from companies where name=''New Co''',0);
select login(7);
select expect('group manager approves','update companies set approval_status=''approved'' where name=''New Co''',1);
select login(3);
select expect('everyone sees approved','select * from companies where name=''New Co''',1);
select expect('others cannot edit it','update companies set name=''x'' where name=''New Co''',0);
select login(4);
select expect('other organisation still cannot','select * from companies',0);
select login(2);
update companies set name='New Co LLC' where name='New Co';
select expect('rep edit needs approval again','select * from companies where name=''New Co LLC'' and approval_status=''pending''',1);

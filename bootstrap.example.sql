-- Run AFTER creating your first therapist user in Supabase Authentication > Users.
-- Replace both placeholders below. Do not paste real patient data here.

do $$
declare
  v_clinic_id uuid;
  v_therapist_user_id uuid := 'REPLACE_WITH_THERAPIST_AUTH_USER_UUID'::uuid;
begin
  insert into public.clinics(name, timezone)
  values ('請填寫院所／試辦單位名稱', 'Asia/Taipei')
  returning id into v_clinic_id;

  insert into public.profiles(id, clinic_id, role, display_name, is_active)
  values (v_therapist_user_id, v_clinic_id, 'therapist', '治療師管理員', true);

  -- 34 placeholders only. Replace names, instructions and videos with material
  -- that your organization is authorized to use and has clinically reviewed.
  insert into public.grasp_activities(id, clinic_id, section, name, instruction, sort_order)
  select
    'a' || n,
    v_clinic_id,
    case when n <= 7 then 1 when n <= 14 then 2 when n <= 21 then 3 when n <= 28 then 4 else 5 end,
    '活動名稱 ' || lpad(n::text,2,'0') || '（請依核准手冊調整）',
    '請治療師依院方採用之 GRASP 手冊填入正確步驟及個別安全注意事項。',
    n
  from generate_series(1,34) as n;

  insert into public.extra_activity_library(clinic_id, name, category, instruction)
  values
    (v_clinic_id,'擦桌子（示意，請治療師確認）','家務活動','依個案坐姿／站姿平衡、上肢能力及居家環境安全評估後指派。'),
    (v_clinic_id,'進食活動（示意，請治療師確認）','日常生活活動','僅依吞嚥與進食安全評估及院方指示執行。'),
    (v_clinic_id,'開關燈（示意，請治療師確認）','居家功能活動','評估動線、平衡、開關高度與跌倒風險，必要時由家屬陪同。');
end $$;

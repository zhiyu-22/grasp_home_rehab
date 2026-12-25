-- Before running this SQL, enable pg_cron in Supabase Dashboard:
-- Integrations -> Cron (or Database -> Extensions) -> enable pg_cron.
-- Supabase PostgreSQL defaults to UTC. 16:05 UTC = 00:05 the next day in Taiwan (Asia/Taipei).
-- This creates task snapshots for all active patients even if they never open the website that day.

select cron.schedule(
  'grasp-daily-task-generation',
  '5 16 * * *',
  'select public.generate_daily_tasks_for_active_patients();'
);

-- Verify scheduled job:
-- select jobid, jobname, schedule, command, active from cron.job where jobname='grasp-daily-task-generation';
-- View recent runs:
-- select * from cron.job_run_details
-- where jobid=(select jobid from cron.job where jobname='grasp-daily-task-generation')
-- order by start_time desc limit 20;

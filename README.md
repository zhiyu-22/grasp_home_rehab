# GRASP 居家上肢復健｜雲端版 v1.0-beta

這是一個以 **GitHub Pages（前端）+ Supabase（Auth、PostgreSQL、RLS、Realtime、Edge Function）** 建置的雲端版初始專案。它取代舊版只使用 `localStorage` 的資料儲存方式。

> **重要：這是雲端整合測試版，不代表已通過醫院正式上線或臨床使用審查。** 在院方資訊、資安、個資／法遵及必要研究倫理程序確認前，僅使用虛構資料。

## 專案檔案

```text
grasp-cloud-v1/
├── index.html / app.js / styles.css / config.js
├── docs/                     # 把上列 4 個前端檔複製到此資料夾供 GitHub Pages 發布
├── README.md
└── supabase/
    ├── schema.sql            # 資料表、RLS、資料庫函式、Realtime
    ├── bootstrap.example.sql # 建立第一個治療師與 34 項佔位活動
    ├── schedule-daily-tasks.example.sql # 每日 00:05 台灣時間產生任務
    ├── config.toml
    └── functions/
        └── patient-admin/
            └── index.ts      # 治療師建立病人及重設 PIN
```

## 本版功能

- 治療師以電子郵件及密碼登入；病人使用治療師核發的登入序號與 8 位數初始 PIN 登入。
- 病人登入序號由系統產生，例如 `GR-XXXXXXXX`；PIN 使用安全亂數產生，僅在建立／重設時顯示一次，不存入病人資料表。
- 治療師可以建立病人、重設病人 PIN、設定 GRASP Level、Brunnstrom stage、其他評估、ADL 觀察及安全注意事項。
- 治療師可以維護 GRASP 34 項活動及額外居家活動資料庫，設定個案活動、次數、組數及備註。
- 治療師可以從個案目前方案一鍵建立範本、修改範本名稱與說明，並套用到另一位個案。
- 每天 00:05（台灣時間）可由 Supabase Cron 為所有有效個案預先建立每日任務快照，即使病人當天未登入，治療師仍可看到尚未回報的任務；病人登入時也會執行補建檢查。每日回報狀態為已完成、部分完成、今日未執行或尚未回報。
- 回報時間及回報者由資料庫自動寫入，不由瀏覽器自行提供。
- 病人只能讀取自己的個案及每日任務，且只能修改每日任務的 `status` 欄位；治療師依院所範圍管理個案。GRASP 及額外活動資料庫僅治療師可查詢／編輯；病人所需的活動說明會複製到每日任務快照中。
- 透過 Supabase Realtime 與重新取得資料，讓不同裝置可看到相同雲端狀態。

## 一、先建立 Supabase 專案

1. 前往 <https://supabase.com/dashboard>，登入並建立新 Project。
2. **先確認這個網站是否會被視為醫療機構電子病歷或醫療資訊系統的一部分。** 本系統可能儲存 GRASP 分級、Brunnstrom stage、ADL 評估與復健回報，屬於應審慎處理的健康／醫療資訊。若適用《醫療機構電子病歷製作及管理辦法》第 8 條，雲端資料儲存地點應在我國境內（特殊情況須經主管機關核准），且雲端服務業者需符合該條要求。Supabase 公布的區域清單目前包含新加坡、東京、首爾等，未列出台灣，因此本專案的 Supabase 連線版只供虛構資料開發測試；真實病人資料應改接院方核准的台灣境內雲端／院內後端，或取得院方及主管機關確認後再決定。
3. **選區域之前先詢問院方資訊／資安及個資管理單位。** Supabase 的資料庫、Auth、Storage 與備份會放在所選 AWS 區域；但供應商說明也指出，部分帳戶資訊、支援、遙測及內容傳遞處理可能在所選區域以外。若院方要求資料必須留在台灣或限定境內處理，請先取得書面確認，不要自行假設選 Singapore 就代表資料完全不會跨境。
4. 建立後進入 Project Settings → API Keys，複製：
   - Project URL
   - Publishable key（瀏覽器可見，常見前綴 `sb_publishable_`）
   - Secret key（只供後端 Edge Function 使用，常見前綴 `sb_secret_`）
5. 開啟 `docs/config.js`（GitHub Pages 實際發布的檔案），填入 Project URL 與 Publishable key：

```js
window.GRASP_CONFIG = {
  SUPABASE_URL: "https://你的專案代碼.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "你的 sb_publishable_..."
};
```

`config.js` 會被網站載入，因此 Publishable key 會公開。**絕對不可把 Secret key、service_role key、資料庫密碼或 Edge Function 管理密鑰放進 `config.js`、`app.js`、GitHub Pages 或任何前端檔案。** 前端 Publishable key 只有在所有資料表都正確啟用 RLS 且權限測試通過後才可使用。

## 二、建立資料庫及權限

1. Supabase Dashboard → SQL Editor → New query。
2. 開啟本資料夾 `supabase/schema.sql`，全文貼入 SQL Editor 執行。
3. 檢查執行結果沒有錯誤。若不是全新專案、已有同名物件，請先備份並由熟悉 PostgreSQL 的人員檢查遷移，不要直接重複執行或刪除正式資料。

此 Schema 建立：

- clinics、profiles、patients
- grasp_activities、extra_activity_library
- patient_plan_items、plan_templates
- daily_tasks、audit_logs
- RLS policies、限制欄位更新的權限、每日任務產生函式及方案儲存函式

### 建立第一位治療師

1. Supabase Dashboard → Authentication → Users → Add user，建立第一個治療師帳號，使用院方管理的工作電子郵件及密碼。
2. 點進該使用者，複製 User UID。
3. 開啟 `supabase/bootstrap.example.sql`，把 `REPLACE_WITH_THERAPIST_AUTH_USER_UUID` 改為剛才複製的 UID，並把院所名稱改成核准的試辦單位名稱。
4. 在 SQL Editor 執行 bootstrap SQL。
5. 這會建立一個 clinic、第一位 therapist profile、34 個「待依手冊替換」佔位活動，以及少數額外居家活動示例。
6. 請勿將佔位活動名稱視為 GRASP 官方項目；治療師須依院方合法採用的手冊版本逐項核對。

建議關閉公開註冊（Authentication → Sign In / Providers 或 Auth 設定中的 Signups），避免訪客自行建立帳號。病人帳號由下方受權限保護的 Edge Function 建立。請確認密碼最短長度允許 8 碼，因病人初始 PIN 為 8 位數字；若啟用必須包含大小寫字母或符號的密碼複雜度規則，需先用測試帳號確認純數字 PIN 能否建立與登入。治療師帳號應使用強密碼並建議啟用 MFA。

## 三、部署病人帳號管理 Edge Function

此函式只允許已登入且在 `profiles` 中為 active therapist 的使用者呼叫。它會建立 Supabase Auth 使用者、病人 profile 及 patients 資料列；PIN 只回傳一次。重設 PIN 時，舊 PIN 立即失效。

### 1. 安裝 Supabase CLI

依官方指引安裝 Supabase CLI：<https://supabase.com/docs/guides/cli>。

### 2. 在終端機執行

先切換到本專案資料夾（包含 `supabase/` 目錄）：

```bash
supabase login
supabase link --project-ref 你的_project_ref
```

`project_ref` 可在 Supabase Project URL 或 Project Settings 中找到。

### 3. 設定 Edge Function Secrets

在 Supabase Dashboard → Edge Functions → Secrets 設定兩個**後端專用** secrets：

- `GRASP_PUBLIC_KEY` = Supabase Publishable key
- `GRASP_ADMIN_KEY` = Supabase Secret key（若你的專案仍使用舊式 API key，應使用 service_role key；不可使用 anon/publishable key 代替管理金鑰）
- `GRASP_ALLOWED_ORIGINS` = 允許呼叫此函式的網站來源，例如 `https://你的GitHub帳號.github.io`。若使用自訂網域，填入 `https://你的網域`。只填來源，不要加 `/repo/` 路徑；多個來源以逗號分隔。正式環境不要加入 `*` 或不必要的 localhost。

`GRASP_ADMIN_KEY` 具管理權限、可繞過一般 RLS，絕對不要貼入 GitHub、前端 `config.js` 或傳給病人。Supabase 文件也明確提醒 secret/service role keys 必須留在伺服器端。請注意：Edge Function 自動提供 `SUPABASE_URL`；本專案使用自訂 secret 名稱 `GRASP_PUBLIC_KEY`、`GRASP_ADMIN_KEY` 與 `GRASP_ALLOWED_ORIGINS`，避免使用保留的 `SUPABASE_` 前綴。Edge Function 的 CORS 不使用萬用字元，僅允許這裡列出的網站來源；CORS 不是登入或資料庫權限的替代品。

### 4. 部署函式

```bash
supabase functions deploy patient-admin
```

成功後，在 Supabase Dashboard → Edge Functions 確認 `patient-admin` 已部署。`supabase/config.toml` 已設定此函式必須驗證 JWT；函式內還會再次檢查呼叫者的 therapist 角色及 clinic。

## 四、把網站部署到 GitHub Pages

建議使用 `/docs` 作為 GitHub Pages 發布來源，讓 Supabase SQL 與 Edge Function 原始碼留在 repo 根目錄而不成為網站路徑的一部分。

在 GitHub Repository 建立以下結構：

```text
你的 repository/
├── docs/
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   └── config.js
└── supabase/
    ├── schema.sql
    ├── bootstrap.example.sql
    ├── config.toml
    └── functions/patient-admin/index.ts
```

上傳本 ZIP 中已準備好的 `docs/` 資料夾（包含 `index.html`、`app.js`、`styles.css`、`config.js`）；`supabase/` 資料夾放在 repository 根目錄。若你是手動逐檔上傳，請確保四個前端檔都放在 `docs/`，而不是只放在 repository 根目錄。

接著：

1. GitHub Repository → Settings → Pages。
2. Build and deployment → Source 選 `Deploy from a branch`。
3. Branch 選 `main`，資料夾選 `/docs`，按 Save。
4. 等待 GitHub Pages 顯示網站網址。
5. GitHub Pages 網站本身是公開可連線的，即使來源 repo 私有也一樣；不要把病人資料、PIN、Secret key、SQL 備份或任何可識別病人的資訊放進發佈目錄。

### 每日任務自動建立（重要）

如果只在病人登入時建立每日任務，病人整天沒打開網站時，治療師就看不到該日的「尚未回報」項目。為此，本專案提供每日排程：

1. 在 Supabase Dashboard 的 Integrations → Cron（或 Database → Extensions）啟用 `pg_cron`。
2. 執行 `supabase/schedule-daily-tasks.example.sql`。
3. 此排程每日 16:05 UTC 執行，換算為台灣時間 00:05；資料庫仍保持 UTC，並在函式內明確轉換為 `Asia/Taipei` 日期。
4. 在 SQL Editor 執行檔案中的 `cron.job` 及 `cron.job_run_details` 查詢，確認工作已建立及成功執行。

若院方不允許啟用 Cron，應先決定替代排程方式；不可假設「病人未登入」就會自動產生當天任務。

## 五、跨裝置同步如何運作

1. 治療師用醫院電腦登入，建立病人帳號，抄下系統顯示一次的登入序號與 PIN。
2. 病人／家屬用手機開啟同一個 GitHub Pages 網址，輸入序號及 PIN。
3. 每日排程先依個案當時的方案建立全體病人的任務快照；病人登入時，前端另呼叫 `ensure_my_daily_tasks()` 作為當日補建檢查。
4. 病人按「已完成／部分完成／今日未執行」時，瀏覽器只更新 `daily_tasks.status`；Postgres trigger 自動記錄 `reported_at` 與 `reported_by`。
5. 治療師在另一台電腦開啟「每日完成紀錄」，從 Supabase 讀取同一筆 `daily_tasks`，不需把資料匯出或傳檔。
6. Supabase Realtime 會推送變更；若裝置暫時離線，回到頁面或重新連線時會再次讀取雲端資料。

**方案延續規則：** 每天 00:05（台灣時間）建立當日任務快照。治療師儲存方案時，如果當天尚未建立快照（例如新個案在 00:05 之後才首次設定方案），系統會立即補建當日任務；如果當日快照已存在，後續修改治療計畫不會覆蓋該日已產生的任務及回報歷史，新方案會從下一個尚未建立快照的日期開始套用。若臨床上需要同一天立即更動，應由治療師和院方定義具稽核的更正流程，不應直接覆寫已回報歷史。

## 六、完成以下驗收，才可考慮小規模真實試辦

- [ ] 建立兩位不同病人帳號，使用兩台不同裝置登入，確認病人 A 看不到病人 B 的姓名、評估、活動或紀錄。
- [ ] 病人不能修改 GRASP Level、Brunnstrom、其他評估、活動劑量、範本或其他病人的資料。
- [ ] 病人只能更改自己每日任務的狀態；不能自行改寫次數、組數、活動名稱或回報時間。
- [ ] 治療師 A 不能讀取其他 clinic 的資料；未登入者不能讀取任何個案資料。
- [ ] 治療師更新方案後，新日任務延續新方案；舊日期的紀錄仍保留原快照。
- [ ] 病人回報後，治療師另一台裝置可看到最新狀態及時間戳記。
- [ ] PIN 重設後舊 PIN 立即不能登入；PIN 不出現在資料表、網址、console 或 GitHub commit。
- [ ] Edge Function 僅接受 `GRASP_ALLOWED_ORIGINS` 列出的來源，且錯誤來源無法由瀏覽器呼叫；同時確認 JWT 與治療師角色驗證正常。
- [ ] 重新整理、關閉瀏覽器、不同手機／電腦登入後，資料仍存在。
- [ ] 院方已確認個資處理依據、告知與同意流程、資料最小化、保存期限、刪除／更正程序、資料外洩通報、供應商合約及跨境傳輸。
- [ ] 完成 RLS 專項測試（建議使用 Supabase pgTAP／`supabase test db`），不要只靠 UI 按鈕是否隱藏來判斷安全。

## 七、備份與維護

- 請設定定期資料匯出，並將備份放在院方核准、權限受控的位置；不要把含病人資料的 SQL dump 放進 GitHub。
- Supabase 不同方案的自動備份保留天數不同；免費方案需要自行定期匯出。確認備份是否包含 Storage 檔案、如何還原、誰能存取，以及演練復原流程。
- 定期檢查 Auth 使用者、RLS policies、Edge Function Secrets、操作稽核及異常登入。
- 活動影片目前採外部 URL。若影片涉及可識別病人或臨床錄影，不要上傳到公開平台；請依院方核准的儲存與存取方式處理。

## 限制及待辦

- 此版是雲端架構 beta，未連接任何真實 Supabase 專案，也未在使用者的 GitHub Repository 部署。需由專案管理者完成上述設定並執行驗收。
- 尚未包含病人個人資料匯入、家屬獨立帳號、多院所管理、正式資料匯出、刪除／更正申請工作流、版本化臨床處方簽核及院內單一登入。
- 34 項 GRASP 活動仍是佔位資料，不是官方活動清單或治療劑量建議。
- 目前登入序號使用不含個資的隨機代碼；PIN 為 8 位數，遺失時由治療師重設。短 PIN 仍需搭配 Supabase Auth 的速率限制／防暴力猜測設定；正式使用前請院方資安人員驗證登入防護。院方可要求更高強度驗證或改用不同登入方式。
- 請先使用虛構資料完成安全與臨床流程驗收，再考慮進入正式病人試辦。

;;; org-edit.el --- Let Org make agents' state and date changes  -*- lexical-binding: t; -*-

;; Batch entry points, run through the org-edit wrapper:
;;   org-edit-todo      FILE HEADING STATE [--expect STATE] [--report LINE]
;;                      [--request KEY --host HOST [--agent AGENT] [--depends REFS] --note TEXT]
;;   org-edit-remove-dependencies FILE id:UUID --expect STATE --revision HASH --remove REFS --request KEY --note TEXT
;;   org-edit-schedule  FILE HEADING WHEN
;;   org-edit-deadline  FILE HEADING WHEN
;;   org-edit-date      WHEN
;;   org-edit-id        FILE HEADING: add an ID unless it has one, and print it
;;   org-edit-session   FILE HEADING LINK: record a herdr-link stamp in :SESSIONS:, and print it
;;   org-edit-update-task FILE HEADING JSON
;;   org-edit-reschedule-task FILE id:UUID WHEN JSON
;;   org-edit-reassign-task FILE id:UUID JSON (revision, request, note, agents)
;;   org-edit-pause-task FILE id:UUID JSON (revision, request, note): queued AUTO to HOLD
;;   org-edit-reply     FILE HEADING JSON (who, text): the user's LOGBOOK reply
;;   org-edit-checkbox  FILE HEADING JSON (revision, line, text, checked): tick one checklist item
;;   org-edit-live      FILE HEADING on|off: June's :live: tag on a WORK task an agent session holds
;;   org-edit-live      FILE HEADING working|reopen|rest: WORK while an agent works, then back
;;
;; Task content updates use a read revision and preserve old wording in LOGBOOK.
;; States and dates go through Org, so CLOSED,
;; repeaters, LOGBOOK entries, and weekdays come out as Emacs makes them.
;; HEADING is a title without keyword, priority, or tags, an outline path
;; such as "Hockey / Practice", or id:UUID.
;; Loading org-dispatch.el shares its TODO keywords and settings.

(require 'org-dispatch)
(require 'org-id)

;; Jon's Emacs logs a repeating task's completion; the dispatcher keeps its own run log.
(setq org-log-repeat 'time
      backtrace-on-error-noninteractive nil)

(defconst org-edit--cookie-re "\\`\\(?:[.+]?\\+\\|--?\\)[0-9]+[hdwmy]\\'"
  "A repeater or warning, such as +1w, .+1d, or -2d.")

(defconst org-edit--date-re
  (concat "\\`\\(?:[0-9]\\{4\\}-[0-9]\\{2\\}-[0-9]\\{2\\}\\|[+-][0-9]+[dwmy]\\|today\\|tomorrow"
          "\\|mon\\(?:day\\)?\\|tue\\(?:sday\\)?\\|wed\\(?:nesday\\)?\\|thu\\(?:rsday\\)?"
          "\\|fri\\(?:day\\)?\\|sat\\(?:urday\\)?\\|sun\\(?:day\\)?\\)\\'")
  "Date words org-edit accepts. `org-read-date' reads anything else as today.")

(defconst org-edit--time-re
  "\\`\\([0-9]\\{1,2\\}:[0-5][0-9]\\)\\(?:-\\([0-9]\\{1,2\\}:[0-5][0-9]\\)\\)?\\'")

(defconst org-edit--clock-re "\\`\\([0-9]\\{1,2\\}\\)\\(?::\\([0-5][0-9]\\)\\)?\\(am\\|pm\\)\\'"
  "A twelve-hour time, such as 9am or 9:30pm.")

(defconst org-edit--later-re "\\`\\+\\([0-9]+\\)\\(h\\|min\\)\\'"
  "A start this many hours or minutes from now, such as +2h or +30min.")

(defun org-edit--clock (word)
  "WORD, a twelve-hour time, as HH:MM."
  (string-match org-edit--clock-re word)
  (let ((hour (string-to-number (match-string 1 word)))
        (minute (or (match-string 2 word) "00")))
    (unless (<= 1 hour 12) (error "no such time %s" word))
    (format "%d:%s" (+ (% hour 12) (if (equal (match-string 3 word) "pm") 12 0)) minute)))

(defun org-edit--args (n usage)
  "Pop N command-line arguments, or fail with USAGE."
  (let ((args (seq-take command-line-args-left n)))
    (setq command-line-args-left nil)
    (unless (and (= (length args) n) (not (member "" args)))
      (error "usage: org-edit %s" usage))
    args))

(defun org-edit--stamp (when)
  "The active timestamp for WHEN: one date word, an optional time or
range, and optional repeater and warning cookies."
  (let (date time end cookies)
    (dolist (word (split-string (downcase when)))
      (cond
       ;; +2h is a start from now, before any date; after one, a repeater.
       ((and (not date) (not time) (string-match org-edit--later-re word))
        (let ((at (time-add nil (* 60 (string-to-number (match-string 1 word))
                                    (if (equal (match-string 2 word) "h") 60 1)))))
          (setq date (format-time-string "%F" at) time (format-time-string "%H:%M" at))))
       ;; +3d is the date until there is one, then a repeater.
       ((and date (string-match-p org-edit--cookie-re word)) (push word cookies))
       ((string-match org-edit--time-re word)
        (when time (error "two times in %S" when))
        (setq time (match-string 1 word) end (match-string 2 word)))
       ((string-match-p org-edit--clock-re word)
        (when time (error "two times in %S" when))
        (setq time (org-edit--clock word)))
       ((string-match-p org-edit--date-re word)
        (when date (error "two dates in %S" when))
        (setq date word))
       (t (error "not a date, time, or cookie: %S (use YYYY-MM-DD, +3d, fri, 14:00, 9am, +2h, +1w)" word))))
    (dolist (clock (delq nil (list time end)))
      (unless (< (string-to-number clock) 24)
        (error "no such time %s" clock)))
    ;; A time alone is today's.
    (when (and time (not date)) (setq date "today"))
    (unless date (error "no date in %S" when))
    (let ((day (org-read-date nil t (if (equal date "tomorrow") "+1d" date)))
          (pad (lambda (hm) (if (= (length hm) 4) (concat "0" hm) hm))))
      ;; org-read-date rolls 2026-02-30 into March and clamps years past 2037; refuse rather than move the date.
      (when (and (string-match-p "\\`[0-9]\\{4\\}-" date)
                 (not (equal (format-time-string "%F" day) date)))
        (error "no such date %s; Org would read it as %s" date (format-time-string "%F" day)))
      (format "<%s%s%s%s>"
              (format-time-string "%F %a" day)
              (if time (concat " " (funcall pad time)) "")
              (if end (concat "-" (funcall pad end)) "")
              (mapconcat (lambda (c) (concat " " c)) (nreverse cookies) "")))))

(defun org-edit--path ()
  "Titles from the top-level ancestor down to the heading at point."
  (save-excursion
    (let ((path (list (org-get-heading t t t t))))
      (while (org-up-heading-safe)
        (push (org-get-heading t t t t) path))
      path)))

(defun org-edit--ends-with-p (list suffix &optional same)
  "Non-nil when LIST ends with the elements of SUFFIX."
  (let ((n (- (length list) (length suffix))))
    (and (>= n 0) (cl-every (or same #'equal) (nthcdr n list) suffix))))

(defun org-edit--headings (heading &optional same)
  "Positions of the headings HEADING names in the current buffer.
HEADING is a title, an outline path such as \"Hockey / Practice\" matched
from its end, or id:UUID. A title containing \" / \" still matches whole."
  (if (string-prefix-p "id:" heading)
      (let ((position (org-find-property "ID" (substring heading 3))))
        (and position (list position)))
    (let ((parts (split-string heading " / "))
          titles paths)
      (org-map-entries
       (lambda ()
         (let ((path (org-edit--path)))
           (when (funcall (or same #'equal) (car (last path)) heading)
             (push (point) titles))
           (when (and (cdr parts) (org-edit--ends-with-p path parts same))
             (push (point) paths)))))
      (nreverse (or titles paths)))))


(defvar org-edit-protected
  (let ((env (getenv "ORG_EDIT_PROTECTED")))
    (if (and env (not (string-empty-p env))) (split-string env ":" t) '("feeds/asana.org")))
  "Files under `org-directory' that another program rebuilds, such as the Asana mirror.
Nothing edits them, except the user's own TODO or DONE from June's boards
\(`org-edit todo --protected'), which the mirror may sync back.
June sets ORG_EDIT_PROTECTED from its org.protected config, colon-separated.")

(defvar org-edit--allow-protected nil
  "Non-nil while the user's own state change in a protected file is being made.")

(defun org-edit--protected-p (file)
  "Non-nil when FILE is one of `org-edit-protected'."
  (seq-some (lambda (name) (file-equal-p file (expand-file-name name org-directory))) org-edit-protected))

(defun org-edit--feed-p (file)
  "Non-nil when FILE is in the Org root's feeds/, which other programs generate.
Nothing edits a feed except the user's TODO or DONE in a protected one."
  (file-in-directory-p file (expand-file-name "feeds" org-directory)))

(defun org-edit--user-name-p (who)
  "Non-nil when WHO can sign the user's own LOGBOOK entry: a capitalized name, not an agent's."
  (and (stringp who) (string-match-p "\\`[A-Z][[:alnum:]-]*\\'" who)
       (not (member who '("Agent" "June" "Dispatcher" "Pi" "Claude")))))

;;; Edit receipts

;; June's edits to existing tasks keep their request keys in this host's
;; dispatcher state, in the ledger the author commands use (org-author.el),
;; not in the task's drawer. Each edit runs under the dispatcher lock on the
;; task's host, where every replay of its key arrives.

(declare-function org-author--receipt-file "org-author" (command path request))
(declare-function org-author--read-receipt "org-author" (file))
(declare-function org-author--write-receipt "org-author" (file receipt))
(declare-function org-author--sha "org-author" (text))

(defvar org-edit--receipt nil
  "This edit's receipt while it runs: (LEDGER-FILE . PLIST).")

(defun org-edit--replayed (command file request &optional fingerprint)
  "The stored receipt when COMMAND already applied REQUEST to FILE, else nil.
Refuses a key reused with a different FINGERPRINT, and an interrupted write the
file no longer shows either way. Remembers where this edit's receipt goes."
  (let* ((path (file-truename (expand-file-name file)))
         (ledger (org-author--receipt-file command path request))
         (receipt (org-author--read-receipt ledger))
         (before (and (file-regular-p path) (org-author--sha (org-dispatch--file-text path)))))
    (setq org-edit--receipt
          (cons ledger (list :command command :file path :request request
                             :fingerprint fingerprint :before before)))
    (when receipt
      (unless (equal (plist-get receipt :fingerprint) fingerprint)
        (error "request key reused with different content"))
      (pcase (plist-get receipt :status)
        ("written" receipt)
        ;; Killed between the receipt and the save: the file shows which side
        ;; of the save it is on, unless it changed since.
        ("writing"
         (cond ((equal before (plist-get receipt :after))
                (org-author--write-receipt ledger (plist-put receipt :status "written"))
                receipt)
               ((equal before (plist-get receipt :before)) nil)
               (t (error "cannot tell whether request %s was written: %s changed after an interrupted write; read it again"
                         request (abbreviate-file-name path)))))
        (_ (error "unreadable receipt %s" ledger))))))

(defun org-edit--applied (&rest details)
  "Record this edit's receipt, with DETAILS such as :id, when the file is saved."
  (unless org-edit--receipt (error "no receipt to record"))
  (setcdr org-edit--receipt (append (cdr org-edit--receipt) details (list :applied t))))

(defun org-edit--save ()
  "Save the current buffer, with this edit's receipt saved as writing first and written after."
  (let* ((ledger (car org-edit--receipt))
         (receipt (and org-edit--receipt (plist-get (cdr org-edit--receipt) :applied)
                       (append (cdr org-edit--receipt)
                               (list :at (format-time-string "%FT%T%z")
                                     :after (org-author--sha
                                             (let ((text (buffer-string)))
                                               (if (and require-final-newline (not (string-suffix-p "\n" text)))
                                                   (concat text "\n") text))))))))
    (when receipt (org-author--write-receipt ledger (append receipt '(:status "writing"))))
    (condition-case err
        (save-buffer)
      ;; Refused before the save took: nothing was written, so neither was the receipt.
      (error (when (and receipt (equal (org-author--sha (org-dispatch--file-text buffer-file-name))
                                       (plist-get receipt :before)))
               (ignore-errors (delete-file ledger)))
             (signal (car err) (cdr err))))
    (when receipt
      (org-author--write-receipt
       ledger (append (plist-put (copy-sequence receipt) :after
                                 (org-author--sha (org-dispatch--file-text buffer-file-name)))
                      '(:status "written"))))))

(defun org-edit-receipt ()
  "Print whether COMMAND already applied REQUEST to FILE, as JSON {\"written\": BOOL}."
  (pcase-let ((`(,command ,file ,request) (org-edit--args 3 "receipt COMMAND FILE REQUEST")))
    (let ((org-edit--receipt nil))
      (princ (concat (org-dispatch--json `((written . ,(if (org-edit--replayed command file request) t :false))))
                     "\n")))))

(defun org-edit--at (file heading function &optional quiet)
  "Call FUNCTION at the one heading HEADING names in FILE and save.
Print the heading unless QUIET is non-nil."
  (setq file (expand-file-name file))
  (unless (file-regular-p file) (error "no file %s" file))
  (when (string-search ".sync-conflict-" file)
    (error "%s is a Syncthing conflict copy" file))
  (when (and (org-edit--protected-p file) (not org-edit--allow-protected))
    (error "%s is rebuilt by another program; only its TODO or DONE can be set, from June's boards"
           (file-name-nondirectory file)))
  (when (and (org-edit--feed-p file) (not (org-edit--protected-p file)))
    (error "%s is generated by another program; nothing edits it" (file-name-nondirectory file)))
  (let ((buffer (find-file-noselect file t)))
    (unwind-protect
        (with-current-buffer buffer
          (org-mode)
          (let ((found (org-edit--headings heading)))
            (cond
             ((null found) (error "no heading %S in %s" heading file))
             ((cdr found)
              (error "%d headings %S in %s; give a path such as \"Parent / %s\", or its id:"
                     (length found) heading file (car (last (split-string heading " / "))))))
            (goto-char (car found))
            (funcall function)
            ;; Org writes LOGBOOK entries after the command; batch has no command loop.
            (when (memq #'org-add-log-note post-command-hook)
              (org-add-log-note))
            (when (buffer-modified-p)
              (unless (verify-visited-file-modtime buffer)
                (error "%s changed on disk; read it again before retrying" file))
              (org-edit--save))
            (unless quiet
              (goto-char (car found))
              (org-back-to-heading t)
              (princ (buffer-substring-no-properties
                      (point) (save-excursion (forward-line 1)
                                              (when (looking-at-p org-planning-line-re)
                                                (forward-line 1))
                                              (point)))))))
      (kill-buffer buffer))))

;; Before the save, the task at point gains REFS: the graph must resolve with no
;; missing, duplicate, or circular IDs, as `org-dispatch plan' requires.
(defun org-edit--depends (refs)
  "The heading's DEPENDS plus REFS, after checking the resulting graph."
  (let* ((id (org-entry-get nil "ID"))
         (all (delete-dups (append (split-string (or (org-entry-get nil "DEPENDS") "")) refs)))
         (index (org-dispatch--dependency-index)))
    (when (and id (member (concat "id:" id) all))
      (error "a task cannot depend on itself"))
    (when (and id (plist-get (gethash id index) :duplicate))
      (error "duplicate ID %s; fix it before adding dependencies" id))
    ;; A task without an ID yet cannot be anyone's prerequisite, so it closes no cycle.
    (let ((self (or id "org-edit:new-task")))
      (puthash self (list :id self :heading (org-get-heading t t t t) :depends all) index)
      (org-dispatch--validate-graph (list self) index))
    all))

(defun org-edit--worker-p ()
  "Whether this caller has worker context, not a plain human hc shell.
An agent sets its own session variable; a terminal the dispatcher or herdr-link
started carries an org.session label. A single-writer call from OrgAuthority
sets ORG_EDIT_CALLER_WORKER to \"1\" (worker) or \"0\" (non-worker)."
  (pcase (getenv "ORG_EDIT_CALLER_WORKER")
    ("1" t)
    ("0" nil)
    (_ (when-let* ((terminal (getenv "HC_TERMINAL_ID")))
         (or (getenv "PI_SESSION_ID") (getenv "CLAUDECODE")
             (getenv "CODEX_SESSION_ID") (getenv "CODEX_THREAD_ID")
             (getenv "ANTIGRAVITY_CONVERSATION_ID")
             (let ((record (condition-case nil (org-dispatch--hc "get" terminal)
                             (error (error "hc did not identify the caller; refusing state write")))))
               (and (org-dispatch--label record 'org.session) t)))))))

(defun org-edit--owner-checked-p (host)
  "Non-nil when bot's daemon already verified remote HOST's runner state and sessions."
  (when-let* ((raw (getenv "ORG_EDIT_OWNER_CHECKED")))
    (member host (split-string raw "[, \t]+" t))))

(defun org-edit--clanker-slugs ()
  "Slugs of June's clankers: the folders in clankers/ holding a CARD.org."
  (let ((dir (expand-file-name "clankers" (or (getenv "JUNE_DATA_DIR") (expand-file-name "june" org-directory)))))
    (when (file-directory-p dir)
      (seq-filter (lambda (name) (file-regular-p (expand-file-name "CARD.org" (expand-file-name name dir))))
                  (directory-files dir nil "\\`[a-z0-9][a-z0-9-]*\\'")))))

(defun org-edit-todo ()
  "Set FILE HEADING to STATE, optionally checking --expect STATE.
For LOOK, DONE or HOLD, --report LINE (once --headline) binds a fresh agent's report to this write.
--protected makes the user's own TODO or DONE in a file another program
rebuilds (`org-edit-protected'), and allows nothing else.
--who NAME makes a resume the user's own, from June's boards: the note is
written in NAME's LOGBOOK entry, and REVIEW and DEPLOY are left as they are.
June uses --request KEY --host HOST --note TEXT to resume a task once, --agent
AGENT to change who runs it, and --depends \"id:A id:B\" to add prerequisites in
the same save, so the dispatcher never sees the task AUTO without them.
STATE NONE removes the keyword, and --expect NONE names a heading without one:
both only between no state and the board's plain states (TODO, HOLD, DONE).
Scoped approvals use --revision SHA256. --live-content JSON|none retains
approval for unchanged scope. --deployment JSON authorizes one dispatch only.
Both leave the general DEPLOY flag off.
Coding workers must not set AUTO; that permission lives in instructions."
  (let* ((args command-line-args-left)
         (file (pop args)) (heading (pop args)) (state (upcase (or (pop args) "")))
         expected request host agent note depends headline revision live-content grant deployment deployment-grant
         result protected who)
    (setq command-line-args-left nil)
    (unless (and file heading (not (string-empty-p state)))
      (error "usage: org-edit todo FILE HEADING STATE [--expect STATE] [--report LINE] [--request KEY --host HOST [--agent AGENT] [--depends REFS] [--revision SHA256] [--live-content JSON|none] [--deployment JSON] --note TEXT]"))
    (while args
      (let ((flag (pop args)) value)
        (if (equal flag "--protected") (setq protected t)
        (setq value (pop args))
        (unless (and value (not (string-empty-p value))) (error "missing value for %s" flag))
        (pcase flag
          ("--who" (setq who value))
          ("--expect" (setq expected (upcase value)))
          ("--request" (setq request value))
          ("--host" (setq host value))
          ("--agent" (setq agent value))
          ("--note" (setq note value))
          ("--depends" (setq depends (split-string value)))
          ((or "--report" "--headline") (setq headline (org-dispatch--validate-headline value)))
          ("--revision" (setq revision value))
          ("--live-content" (setq live-content value))
          ("--deployment" (setq deployment value))
          (_ (error "unknown option %s" flag))))))
    (when protected
      (unless (member state (org-dispatch-task-states "protected")) (error "--protected sets only TODO or DONE"))
      (when (or request host agent note depends headline revision live-content deployment who)
        (error "--protected allows only --expect"))
      (when (org-edit--worker-p) (error "--protected is the user's, not a coding worker's"))
      (unless (org-edit--protected-p (expand-file-name file))
        (error "%s is not a protected file" file)))
    (when who
      (unless (org-edit--user-name-p who) (error "--who needs the user's own name"))
      (unless request (error "--who goes with a resume's --request"))
      (when (org-edit--worker-p) (error "--who is the user's, not a coding worker's")))
    (when (or (equal state "NONE") (equal expected "NONE"))
      (when (or request host agent note depends headline revision live-content deployment who protected)
        (error "a move to or from no state takes only --expect"))
      (unless expected (error "a move to or from no state needs --expect"))
      (unless (member (if (equal state "NONE") expected state) (org-dispatch-task-states "plain"))
        (error "only %s go to or from no state" (string-join (org-dispatch-task-states "plain") ", "))))
    (when (and headline (not (member state (org-dispatch-task-states "reportable"))))
      (error "--report is only for LOOK, DONE, or HOLD"))
    (when (and revision (not (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)))
      (error "revision must be SHA256 from org_read_task"))
    (when (and live-content (not revision)) (error "live-content needs --revision from org_read_task"))
    (when (and live-content (not (equal live-content "none")))
      (setq grant (org-dispatch--parse-scoped-approval live-content "live-content")))
    (when deployment
      (unless revision (error "deployment needs --revision from org_read_task"))
      (when who (error "deployment approval through --deployment requires June's resume"))
      (unless (and note (not (string-empty-p (string-trim note))))
        (error "deployment needs --note recording the user's approval"))
      (setq deployment-grant (org-dispatch--parse-scoped-approval deployment "scoped deployment")))
    (when (or request host agent note depends live-content deployment revision)
      (unless (and (equal state "AUTO") request host note (member expected (org-dispatch-task-states "resumable")))
        (error "resuming needs AUTO, --expect TODO|LOOK|HOLD, --request, --host, and --note"))
      (unless (member host org-dispatch-hosts) (error "unknown dispatcher host %s" host))
      (when (and agent (not (or (member agent org-dispatch-launchable)
                                (member agent (org-edit--clanker-slugs)))))
        (error "unknown agent %s" agent))
      (when (or (string-match-p "[\n\r]" request) (string-match-p "[\n\r]" note))
        (error "request and note must each be one line"))
      (dolist (ref depends)
        (unless (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" ref)
          (error "--depends takes id:UUID references, not %s" ref))))
    (let ((org-edit--allow-protected protected))
    (org-edit--at
     file heading
     (lambda ()
       ;; A replay never grants AUTO a second time, even after the worker finishes.
       (let ((replay (and request (equal request (org-entry-get nil "JUNE_REQUEST")))))
         (unless replay
           (when (and expected (not (equal expected (or (org-dispatch-heading-state) "NONE"))))
             (error "expected %s, found %s; read the task again" expected (or (org-dispatch-heading-state) "no state")))
           (when (and request (or (org-entry-get nil "LIVE_CONTENT") (org-entry-get nil "LIVE_CONTENT_SCOPE"))
                      (not revision))
             (error "retaining or revoking live-content approval needs --revision from org_read_task"))
           (when (and revision
                      (not (equal revision (secure-hash 'sha256 (encode-coding-string
                                             (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)) 'utf-8)))))
             (error "task revision changed; read the task again"))
           (when request
             (let ((content (if live-content
                                (when grant (org-dispatch--approval-scope "live-content"))
                              (org-dispatch--live-content))))
               (when deployment-grant
                 (when content (error "cannot combine deployment approval with live-content approval"))
                 (org-dispatch--approval-scope "scoped deployment"))))
           ;; Keywords are buffer-local, and a file may set its own.
           (unless (or (equal state "NONE") (member state org-todo-keywords-1))
             (error "STATE is one of %s" (string-join org-todo-keywords-1 " ")))
           (when (and (org-dispatch--in-loop-p)
                      (member state '("AUTO" "DONE" "NONE")))
             (error "task has a review contract; use org-edit review for fixes or acceptance, ask Jon to change scope"))
           (when depends (setq depends (org-edit--depends depends)))
           ;; Protect general state writes too, without treating human Herdr
           ;; shells or June's daemon as workers. This is a cooperative guard.
           (cond ((org-edit--worker-p)
                  (when deployment-grant (error "a coding worker cannot grant deployment approval"))
                  (org-dispatch--check-stopped-task t))
                 ((equal state "AUTO") (org-dispatch--check-stopped-task)))
           (when request
             (org-id-get-create)
             ;; The drawer decides where and how it runs; tags are left as they are.
             (if agent
                 ;; AGENTS wins over AGENT in the dispatcher, so a new agent replaces
                 ;; the whole list; a different worker also starts fresh.
                 (let ((old (or (org-entry-get nil "AGENTS") (org-entry-get nil "AGENT"))))
                   (unless (equal (split-string (or old "")) (list agent))
                     (org-edit--retire-sessions))
                   (org-entry-delete nil "AGENTS")
                   (org-entry-put nil "AGENT" agent))
               (unless (or (org-entry-get nil "AGENT") (org-entry-get nil "AGENTS"))
                 (org-entry-put nil "AGENT" (org-dispatch--default "agent" "pi"))))
             (org-entry-put nil "HOST" host)
             (org-entry-put nil "JUNE_REQUEST" request)
             ;; June's resume requires Jon's review and leaves the general deployment
             ;; flag off. Both are defaults, so the drawer names them only to override
             ;; a file's #+PROPERTY: REVIEW.
             (unless who
               (org-entry-delete nil "REVIEW")
               (unless (eq (org-dispatch--review-mode) 'jon) (org-entry-put nil "REVIEW" "yes"))
               (org-entry-delete nil "DEPLOY"))
             (when live-content
               (if grant
                   (progn
                     (org-entry-put nil "LIVE_CONTENT" (org-dispatch--json grant))
                     (org-entry-put nil "LIVE_CONTENT_SCOPE" (org-dispatch--approval-scope "live-content")))
                 (org-entry-delete nil "LIVE_CONTENT")
                 (org-entry-delete nil "LIVE_CONTENT_SCOPE")))
             (org-dispatch--clear-scoped-deploy)
             (when deployment-grant
               (org-entry-put nil "SCOPED_DEPLOY" (org-dispatch--json deployment-grant))
               (org-entry-put nil "SCOPED_DEPLOY_SCOPE" (org-dispatch--deployment-scope deployment-grant)))
             (when depends (org-entry-put nil "DEPENDS" (string-join depends " ")))
             (org-dispatch--say (or who "June") note)
             (when deployment-grant
               (org-dispatch--say "June"
                 (format "Scoped deployment approval recorded for the next dispatch. Use it only when its worker prompt includes scoped deployment authorization. Target: %s. Allowed operations: %s. Limits: %s."
                         (alist-get 'target deployment-grant) (alist-get 'actions deployment-grant)
                         (alist-get 'limits deployment-grant))))
             (when live-content
               (org-dispatch--say "June"
                 (if grant
                     (format "Scoped live-content approval: target %s; actions %s; limits %s. Code deployment remains forbidden."
                             (alist-get 'target grant) (alist-get 'actions grant) (alist-get 'limits grant))
                   "Scoped live-content approval revoked. Production access needs separate approval."))))
           (if (equal state "NONE")
               (org-todo 'none)
             (org-dispatch--todo state headline)
             ;; WORK by decision, not only while June sees an agent at it (org-edit-live).
             (when (and (equal state "WORK") (org-entry-get nil "LIVE_FROM"))
               (org-entry-delete nil "LIVE_FROM"))))
         (when request
           (setq result `((id . ,(org-entry-get nil "ID"))
                          (title . ,(org-get-heading t t t t))
                          (host . ,host)
                          (agents . ,(vconcat (split-string (or (org-entry-get nil "AGENTS") (org-entry-get nil "AGENT") ""))))
                          (depends . ,(vconcat (split-string (or (org-entry-get nil "DEPENDS") ""))))
                          (written . ,(if replay :false t)))))))
     request))
    (when request (princ (concat (org-dispatch--json result) "\n")))))

(defun org-edit-stop-task ()
  "Park a dispatcher task, then stop its exact worker and record the result.
The wrapper holds the launch lock. A failed stop stays parked and cannot resume.
A WORK task no dispatcher run owns, such as one an interactive session left,
is parked at HOLD with the same receipt and touches no terminal."
  (let* ((args command-line-args-left)
         (file (pop args)) (heading (pop args))
         revision request note state replay confirmed result outcome unowned
         (create-lockfiles t) (file-precious-flag t))
    (setq command-line-args-left nil)
    (unless (and file heading (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" heading))
      (error "stop-task needs FILE and id:UUID"))
    (while args
      (let ((flag (pop args)) (value (pop args)))
        (pcase flag
          ("--revision" (setq revision value))
          ("--request" (setq request value))
          ("--note" (setq note value))
          (_ (error "unknown option %s" flag)))))
    (unless (and revision (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)
                 request (not (string-empty-p request)) note (not (string-empty-p (string-trim note)))
                 (not (string-match-p "[\n\r]" (concat request note))))
      (error "stop-task needs --revision SHA256, --request KEY and one-line --note"))
    (when (directory-files (file-name-directory (expand-file-name file)) nil
                           (concat "\\`" (regexp-quote (file-name-base file)) "\\.sync-conflict-.*\\.org\\'"))
      (error "resolve the file's Syncthing conflict copies first"))
    (org-edit--at
     file heading
     (lambda ()
       (let* ((task (org-dispatch--task)) (id (plist-get task :id))
              (node (gethash id (org-dispatch--dependency-index)))
              (state-file (org-dispatch--state-file id)))
         (unless (and node (not (plist-get node :duplicate))
                      (member (file-truename file) (mapcar #'file-truename (org-dispatch--agenda-files))))
           (error "stop-task needs a unique task ID in a live agenda file"))
         (when (or (plist-get task :problem) (not (equal (plist-get task :host) org-dispatch-host)))
           (error "stop-task must run on the task's dispatcher host"))
         (setq state (and (file-exists-p state-file)
                          (with-temp-buffer (insert-file-contents state-file)
                                            (json-parse-buffer :object-type 'plist))))
         ;; A new tool call may recover the same pending stop after an error.
         ;; HOLD with a receipt is also a no-op, never a second interruption.
         (cond
          ((and (equal (plist-get state :status) "stopping") (plist-get state :stop-request))
           (setq request (plist-get state :stop-request)))
          ((and (equal (org-dispatch-heading-state) "HOLD") (org-entry-get nil "JUNE_STOP_REQUEST")
                (equal (org-entry-get nil "JUNE_STOP_REQUEST") (org-entry-get nil "JUNE_STOPPED")))
           (setq request (org-entry-get nil "JUNE_STOP_REQUEST"))))
         (setq replay (equal request (org-entry-get nil "JUNE_STOP_REQUEST"))
               confirmed (and replay (equal request (org-entry-get nil "JUNE_STOPPED"))))
         ;; No dispatcher run owns the task: none starting, running, stopping or uncertain in its state file, or,
         ;; with that file gone, no busy terminal still labelled as the dispatcher's for the task.
         (setq unowned (and (not confirmed) (not replay) (equal (org-dispatch-heading-state) "WORK")
                            (if state (member (plist-get state :status) '("finished" "stopped"))
                              (not (org-dispatch--busy-workers id)))))
         (when unowned
           (unless (equal revision (secure-hash 'sha256 (encode-coding-string
                                    (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)) 'utf-8)))
             (error "task revision changed; read the task again"))
           (org-entry-put nil "JUNE_STOP_REQUEST" request)
           (org-entry-put nil "JUNE_STOPPED" request)
           (org-todo "HOLD")
           (org-dispatch--say
             "June" (concat "Stop requested for a WORK task no dispatcher run owns; parked at HOLD without touching any terminal. An interactive session still on it has to stop by itself. " note)))
         (unless (or confirmed unowned)
           (unless (and state (equal (plist-get state :id) id)
                        (equal (plist-get state :file) (plist-get task :file))
                        (plist-get state :session) (plist-get state :terminal)
                        ;; The run's own agent, and its session as the task's :SESSIONS: link names it for that
                        ;; agent. A task listing AGENTS, as every roster task does, names no single agent.
                        (member (plist-get state :agent) org-dispatch-launchable)
                        (or (null (plist-get task :agent)) (equal (plist-get state :agent) (plist-get task :agent)))
                        (or replay (equal (plist-get state :session)
                                          (org-dispatch--session-for (plist-get task :sessions) (plist-get state :agent)
                                                                     (plist-get task :stopped))))
                        (or (equal (plist-get state :status) "running")
                            (and (equal (plist-get state :status) "stopping")
                                 (equal (plist-get state :stop-request) request))))
             (error "no matching dispatcher run to stop; inspect the task and worker"))
           (unless replay
             (unless (equal (org-dispatch-heading-state) "WORK") (error "only a WORK dispatcher task can stop"))
             (unless (equal revision (secure-hash 'sha256 (encode-coding-string
                                      (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)) 'utf-8)))
               (error "task revision changed; read the task again"))
             ;; Durable suppression precedes HOLD and any input. Recovery uses the same request.
             (setq state (plist-put state :stop-request request))
             (org-dispatch--save-state (plist-put state :status "stopping"))
             (org-entry-put nil "JUNE_STOP_REQUEST" request)
             (org-entry-put nil "JUNE_STOP_SESSIONS"
               (string-join (delete-dups (delq nil
                 (append (split-string (or (org-entry-get nil "JUNE_STOP_SESSIONS") ""))
                         (list (org-entry-get nil "JUNE_STOP_SESSION") (plist-get state :session))))) " "))
             (org-entry-put nil "JUNE_STOP_SESSION" (plist-get state :session))
             (org-todo "HOLD")
             (org-dispatch--say
               "June" (concat "Stop requested; parked at HOLD before checking the worker. " note)))
           (unless (equal (org-dispatch-heading-state) "HOLD")
             (error "stop pending but task is not HOLD; inspect before continuing")))
         (setq result `((id . ,id) (title . ,(org-get-heading t t t t))
                        (state . ,(org-dispatch-heading-state)) (replay . ,(if replay t :false)))))) t)
    ;; June's subscriptions hear of the HOLD from this host's run log.
    (unless replay
      (org-dispatch--log-event "task-changed" (list :id (alist-get 'id result) :run (plist-get state :run)
                                                    :started (plist-get state :started) :heading (alist-get 'title result))
                               "--state" "HOLD" "--note" "stopped"))
    ;; Recover a crash after the Org receipt but before the local state save.
    (when confirmed
      (let ((state-file (org-dispatch--state-file (substring heading 3))))
        (when (file-exists-p state-file)
          (let ((old (with-temp-buffer (insert-file-contents state-file)
                                      (json-parse-buffer :object-type 'plist))))
            (when (and (equal (plist-get old :stop-request) request)
                       (equal (plist-get old :status) "stopping"))
              (org-dispatch--save-state (plist-put old :status "stopped")))))))
    (when unowned (setq outcome "unowned"))
    (unless (or confirmed unowned)
      (setq outcome (org-dispatch--interrupt-session state))
      ;; Re-read after waiting; never overwrite a concurrent worker or editor save.
      (org-edit--at
       file heading
       (lambda ()
         (unless (and (equal request (org-entry-get nil "JUNE_STOP_REQUEST"))
                      (equal (org-dispatch-heading-state) "HOLD"))
           (error "task changed during interruption; stop remains unconfirmed"))
         (org-entry-put nil "JUNE_STOPPED" request)
         (org-dispatch--say
           "June" (format "Worker %s %s. Task remains HOLD; reassignment needs a separate authorized resume."
                          (plist-get state :terminal)
                          (pcase outcome
                            ("gone" "had already exited")
                            ("settled" "was not working and was left running")
                            ("interrupted" "stopped its turn at the interrupt")
                            ("background" "stopped its turn and its background tasks at the interrupt")
                            ("killed" "did not stop at the interrupt and was killed"))))) t)
      (org-dispatch--save-state (plist-put state :status "stopped")))
    (princ (concat (org-dispatch--json (append result `((stopped . t) (outcome . ,(or outcome "confirmed")))))
                   "\n"))))

(defun org-edit-remove-dependencies ()
  "Remove selected edges on this host, pausing AUTO before a separate resume.
The wrapper holds the dispatcher's lock. Compare the whole task revision,
keep what was said append-only, and never change prose or launch a worker here."
  (let* ((args command-line-args-left)
         (file (pop args)) (heading (pop args))
         expected revision refs request note result done (org-edit--receipt nil)
         ;; Cooperate with interactive Emacs and replace the file atomically.
         (create-lockfiles t) (file-precious-flag t))
    (setq command-line-args-left nil)
    (unless (and file heading (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" heading))
      (error "remove-dependencies needs FILE and id:UUID"))
    (while args
      (let ((flag (pop args)) (value (pop args)))
        (unless (and value (not (string-empty-p value))) (error "missing value for %s" flag))
        (pcase flag
          ("--expect" (setq expected value))
          ("--revision" (setq revision value))
          ("--remove" (setq refs (delete-dups (split-string value))))
          ("--request" (setq request value))
          ("--note" (setq note value))
          (_ (error "unknown option %s" flag)))))
    (unless (and (member expected (cons (org-dispatch-task-states "queued") (org-dispatch-task-states "resumable")))
                 revision (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)
                 refs request note (not (string-empty-p (string-trim note)))
                 (not (string-match-p "[\n\r]" (concat request note))))
      (error "need --expect TODO|LOOK|HOLD|AUTO, --revision SHA256, --remove REFS, --request KEY and one-line --note"))
    (dolist (ref refs)
      (unless (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" ref)
        (error "--remove takes id:UUID references, not %s" ref)))
    (when (directory-files (file-name-directory (expand-file-name file)) nil
                           (concat "\\`" (regexp-quote (file-name-base file)) "\\.sync-conflict-.*\\.org\\'"))
      (error "resolve the file's Syncthing conflict copies first"))
    (setq done (org-edit--replayed "remove-dependencies" file request))
    (org-edit--at
     file heading
     (lambda ()
       (let* ((id (org-entry-get nil "ID"))
              ;; Before the ledger, the key was kept in the drawer.
              (replay (or done (equal request (org-entry-get nil "JUNE_DEPENDENCY_EDIT"))))
              (task (org-dispatch--task))
              (old (plist-get task :depends))
              (remaining (seq-remove (lambda (ref) (member ref refs)) old)))
         (unless replay
           (unless (equal expected (org-dispatch-heading-state))
             (error "expected %s, found %s; read the task again" expected (org-dispatch-heading-state)))
           (unless (equal revision (secure-hash 'sha256 (encode-coding-string
                                  (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)) 'utf-8)))
             (error "task revision changed; read the task again"))
           ;; A remote dispatcher cannot be locked by this process.
           (when (or (plist-get task :problem) (not (equal (plist-get task :host) org-dispatch-host)))
             (error "dependency removal must run on the task's dispatcher host"))
           (let ((state-file (org-dispatch--state-file id)))
             (when (file-exists-p state-file)
               (let ((state (with-temp-buffer (insert-file-contents state-file)
                                             (json-parse-buffer :object-type 'plist))))
                 (when (member (plist-get state :status) '("starting" "running"))
                   (error "task still has an active dispatcher run; wait for it to finish")))))
           ;; Recheck every local linked session under the launch lock, including historical runs.
           ;; June checks remote sessions before invoking us.
           (let ((end (save-excursion (org-end-of-subtree t t) (point))) sessions)
             (save-excursion
               (while (re-search-forward (format "herdr:%s/[^: \n]+:\\(%s\\)"
                                                (regexp-quote org-dispatch-host) org-dispatch-session-re) end t)
                 (push (match-string 1) sessions)))
             (dolist (session (delete-dups sessions))
               (dolist (row (condition-case nil (org-dispatch--session-terminals session)
                              (error (error "hc did not return terminal status; dependency removal refused"))))
                 (when (member (org-dispatch--status (org-dispatch--terminal (alist-get 'address row)))
                               '("working" "blocked" "unknown"))
                   (error "task still has an active agent; wait for it to finish")))))
           (let* ((index (org-dispatch--dependency-index)) (node (gethash id index)))
             (unless node (error "task ID %s is missing from the agenda" id))
             (when (plist-get node :duplicate) (error "duplicate task ID %s" id))
             (dolist (ref refs)
               (unless (member ref old) (error "dependency edge %s is absent; read the task again" ref)))
             ;; An explicitly removed dangling ID is repairable. Every remaining edge must still resolve.
             (puthash id (list :id id :depends remaining) index)
             (org-dispatch--validate-graph (list id) index))
           (if remaining (org-entry-put nil "DEPENDS" (string-join remaining " "))
             (org-entry-delete nil "DEPENDS"))
           (org-entry-delete nil "JUNE_DEPENDENCY_EDIT")
           (org-edit--applied :id id)
           (when (equal expected "AUTO")
             (org-todo "HOLD"))
           (org-dispatch--say
             "June" (format "Removed DEPENDS edges %s. %s%s Other instructions remain in force."
                            (string-join refs " ") note
                            (if (equal expected "AUTO")
                                " Paused AUTO at HOLD; re-read Scope and LOGBOOK before explicitly resuming." ""))))
         (setq result `((id . ,id) (title . ,(org-get-heading t t t t))
                        (state . ,(org-dispatch-heading-state))
                        (depends . ,(vconcat (split-string (or (org-entry-get nil "DEPENDS") ""))))
                        (written . ,(if replay :false t))))))
     t)
    (princ (concat (org-dispatch--json result) "\n"))))

;; Jon's reply from June's boards: one LOGBOOK entry in his name, nothing else, with
;; any files he attached copied beside the Org file and linked from that entry.
(defvar org-attach-id-dir)
(declare-function org-attach-dir-from-id "org-attach" (id &optional existing))

(defun org-edit--attach-dir (id)
  "The folder for files attached to the heading with ID: Org's own ID layout
under data/ beside the Org file, so they stay in its project folder. Neither
the user's `org-attach-id-dir' nor an inherited DIR property is used: a
dispatched task's DIR is its working directory, often a repository."
  (require 'org-attach)
  (let ((org-attach-id-dir "data/"))
    (expand-file-name (org-attach-dir-from-id id))))

(defun org-edit--unique-file (dir name)
  "A path in DIR for NAME that names no existing file: NAME, else NAME-2.EXT..."
  (let* ((base (file-name-nondirectory name))
         (stem (file-name-sans-extension base)) (ext (file-name-extension base t))
         (path (expand-file-name base dir)) (n 1))
    (while (file-exists-p path)
      (setq n (1+ n) path (expand-file-name (format "%s-%d%s" stem n ext) dir)))
    path))

(defvar org-edit--attached nil
  "Files this reply copied so far, removed again if the reply is not saved.")

(defun org-edit-reply ()
  "Append the user's reply to FILE HEADING's LOGBOOK: JSON with who, text and
optionally files, a list of {path, name} the daemon staged. Each file is copied
to the heading's attachment folder (`org-edit--attach-dir'), the heading gains
an ID when it has none, and the entry links each file relative to FILE. Text
may then be empty. With expect, a state or NONE, the reply is refused unless
the heading is still in it, before anything is written: a reply that goes on
to resume or close the task checks here what that next write will. LOGBOOK
stays append-only and last; no state, schedule or worker changes. Prints the
heading, then id:UUID when it has an ID."
  (pcase-let* ((`(,file ,heading ,json) (org-edit--args 3 "reply FILE HEADING JSON"))
               (spec (json-parse-string json :object-type 'plist :array-type 'list :null-object nil :false-object :false))
               (who (plist-get spec :who)) (text (plist-get spec :text)) (files (plist-get spec :files))
               (expect (plist-get spec :expect))
               (create-lockfiles t) (file-precious-flag t) (id nil))
    (cl-loop for (key _value) on spec by #'cddr do
             (unless (memq key '(:who :text :files :expect)) (error "unknown reply field %s" key)))
    (unless (or (null expect) (and (stringp expect) (string-match-p "\\`[A-Z]+\\'" expect)))
      (error "reply expect is a state such as LOOK, or NONE"))
    (unless (org-edit--user-name-p who)
      (error "reply needs who, the user's own name"))
    (unless (and (listp files) (<= (length files) 10)
                 (cl-every (lambda (f) (and (stringp (plist-get f :path)) (file-name-absolute-p (plist-get f :path))
                                            (file-regular-p (plist-get f :path))
                                            (stringp (plist-get f :name))
                                            (not (string-empty-p (file-name-nondirectory (plist-get f :name))))))
                           files))
      (error "reply files need an absolute path to a readable file and a name each, at most 10"))
    (unless (and (stringp text) (or files (not (string-empty-p (string-trim text))))
                 (not (string-match-p "\r" text)) (not (string-match-p "^\\*+[ \t]" text)))
      (error "reply needs text, without headings"))
    (when (org-edit--worker-p) (error "a reply is the user's, not a coding worker's"))
    (setq file (file-truename file))
    (when (or (equal (file-name-nondirectory file) "asana.org") (org-dispatch-shelved-p file))
      (error "not a writable live Org file: %s" file))
    (let ((org-edit--attached nil) (saved nil))
      (unwind-protect
          (progn
            (org-edit--at
             file heading
             (lambda ()
               (when (and expect (not (equal expect (or (org-dispatch-heading-state) "NONE"))))
                 (error "expected %s, found %s; read the task again" expect (or (org-dispatch-heading-state) "no state")))
               (let ((links
                      (when files
                        (let ((dir (org-edit--attach-dir (org-id-get-create))))
                          (make-directory dir t)
                          (mapcar (lambda (f)
                                    (let ((to (org-edit--unique-file dir (plist-get f :name))))
                                      (copy-file (plist-get f :path) to nil t)
                                      (push to org-edit--attached)
                                      (org-link-make-string
                                       (concat "file:" (file-relative-name to (file-name-directory file)))
                                       (file-name-nondirectory to))))
                                  files)))))
                 (org-dispatch--say
                   who (string-join (delq nil (list (unless (string-empty-p (string-trim text)) (string-trim text))
                                                    (when links (concat "Attached: " (string-join links ", ")))))
                                    "\n"))
                 (setq id (org-entry-get nil "ID")))))
            (setq saved t)
            ;; A heading that gained its ID here is known by it from now on: the boards' key follows.
            (when id (princ (format "id:%s\n" id))))
        ;; A refused or unsaved reply leaves no files behind.
        (unless saved
          (dolist (f org-edit--attached) (ignore-errors (delete-file f))))))))

;; The user's tick from June's boards: one checklist item, found by its line in the
;; subtree the user read, and refused when anything in the heading has changed since.
(defun org-edit-checkbox ()
  "Check or uncheck one checklist item in FILE HEADING: JSON with revision
(the subtree's SHA256 as read), line (the item's line in the subtree, the
heading line being 0), text (the item's words as read, for a second check)
and checked (true or false).  Org updates the item's children and the
statistics cookies above it, as a C-c C-c on the box does."
  (pcase-let* ((`(,file ,heading ,json) (org-edit--args 3 "checkbox FILE HEADING JSON"))
               (spec (json-parse-string json :object-type 'plist :null-object nil :false-object :false))
               (revision (plist-get spec :revision)) (line (plist-get spec :line))
               (text (plist-get spec :text)) (checked (plist-get spec :checked))
               (create-lockfiles t) (file-precious-flag t))
    (cl-loop for (key _value) on spec by #'cddr do
             (unless (memq key '(:revision :line :text :checked)) (error "unknown checkbox field %s" key)))
    (unless (and (stringp revision) (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)
                 (natnump line) (> line 0) (stringp text) (memq checked '(t :false)))
      (error "checkbox needs revision SHA256, line above 0, text and checked true or false"))
    (when (org-edit--worker-p) (error "a tick from the boards is the user's, not a coding worker's"))
    (setq file (org-edit--live-file file))
    (org-edit--at
     file heading
     (lambda ()
       (unless (equal revision (secure-hash 'sha256 (encode-coding-string
                               (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)) 'utf-8)))
         (error "task revision changed; read the task again"))
       (let ((end (save-excursion (org-end-of-subtree t t) (point))))
         (forward-line line)
         (unless (< (point) end) (error "line %d is past the heading" line)))
       ;; The item's first line as read, taken before `looking-at' sets the match
       ;; data; compared from just after the box, so a description item's
       ;; "term :: " counts as part of its words.
       (let ((first (car (split-string (string-trim text) "\n")))
             (box (if (eq checked t) "[X]" "[ ]")))
         (unless (and (looking-at org-list-full-item-re) (match-string 3)
                      (equal first (string-trim (buffer-substring-no-properties
                                                 (match-end 3) (line-end-position)))))
           (error "line %d is not that checklist item; read the task again" line))
         ;; As a C-c C-c over the item and its children would: every box from
         ;; the item to its end takes the new state, then Org fixes the parents'
         ;; boxes and the cookies.  A parent whose box follows its children
         ;; changes with them, rather than being recomputed back.
         (let* ((struct (org-list-struct)) (old (copy-tree struct))
                (parents (org-list-parents-alist struct)) (prevs (org-list-prevs-alist struct))
                (beg (line-beginning-position)) (end (org-list-get-item-end beg struct)))
           (dolist (e (mapcar #'car struct))
             (when (and (>= e beg) (< e end) (org-list-get-checkbox e struct))
               (org-list-set-checkbox e struct box)))
           (org-list-struct-fix-box struct parents prevs (org-entry-get nil "ORDERED"))
           (org-list-struct-apply-struct struct old)
           (org-update-checkbox-count-maybe)
           ;; Say so when Org kept the box (an ORDERED list blocks it), rather
           ;; than report a tick that did not happen.
           (goto-char beg)
           (unless (and (looking-at org-list-full-item-re) (equal (match-string 3) box))
             (error "Org kept line %d as %s; an earlier item must be checked first"
                    line (or (match-string 3) "it was")))))) t)
    (princ "ok\n")))

;; :live: marks a WORK task an agent session holds now, dispatched or started by
;; hand, so Jon's agenda tells agents' work from his own. The dispatcher sets it
;; at launch; June's daemon sets it from the sessions herdr reports and takes it
;; off when the session ends;
;; leaving WORK takes it off at once (org-dispatch--leave-work).
;;
;; A task an agent is at is WORK until its turn ends (Jon, 2026-12-14), though
;; the agent itself left it at LOOK, TODO or HOLD. June sets it (working) and,
;; when the turn ends with the task still as she left it, puts it back (rest):
;; LIVE_FROM holds the prior state and its ASKED or CLOSED stamp. Neither is
;; logged, since nobody decided anything, so the last report in LOGBOOK stands.
;; Any other state change, or an agent's own WORK, settles it and drops
;; LIVE_FROM.
(defun org-edit--quiet-todo (state)
  "Set the heading at point to STATE without a LOGBOOK entry, Org's or the
dispatcher's, which would end the report a return to its state brings back."
  (let ((org-inhibit-logging t) (org-log-done nil) (org-todo-log-states nil)
        (org-after-todo-state-change-hook
         (remq 'org-dispatch--log-state org-after-todo-state-change-hook)))
    (org-todo state)))

(defun org-edit--live-working (reopen)
  (let ((state (org-dispatch-heading-state))
        (stamp (org-entry-get nil (if reopen "CLOSED" "ASKED"))))
    ;; A delayed ordinary turn must never undo an explicit completion.
    (if reopen
        (unless (equal state "DONE") (error "only a DONE task can reopen"))
      (unless (member state '("TODO" "LOOK" "HOLD"))
        (error "only a TODO, LOOK or HOLD task goes to WORK with its agent")))
    (when (org-dispatch--in-loop-p) (error "a task under review changes state only with its review"))
    (org-edit--quiet-todo "WORK")
    (when (and reopen stamp) (org-add-planning-info nil nil 'closed))
    (org-entry-put nil "LIVE_FROM" (string-join (delq nil (list state stamp)) " "))
    (org-toggle-tag "live" 'on)))

(defun org-edit--live-rest ()
  (when-let* ((from (org-entry-get nil "LIVE_FROM")))
    (when (and (equal (org-dispatch-heading-state) "WORK")
               (string-match "\\`\\(TODO\\|LOOK\\|HOLD\\|DONE\\)\\(?: \\(.+\\)\\)?\\'" from))
      (let ((state (match-string 1 from)) (stamp (match-string 2 from)))
        (org-edit--quiet-todo state)
        (when stamp
          (if (equal state "DONE") (org-add-planning-info 'closed stamp)
            (org-entry-put nil "ASKED" stamp)))))
    (org-entry-delete nil "LIVE_FROM")))

(defun org-edit-live ()
  "Put June's :live: tag on FILE HEADING (on), which must be in WORK, or take it off (off).
Or set it to WORK while an agent works on it (working), and back (rest).
One already as asked writes nothing."
  (pcase-let ((`(,file ,heading ,turn) (org-edit--args 3 "live FILE HEADING on|off|working|reopen|rest")))
    (unless (member turn '("on" "off" "working" "reopen" "rest")) (error "live takes on or off, working, reopen or rest"))
    (when (org-edit--worker-p) (error ":live: is June's, from the sessions she sees, not a coding worker's"))
    (setq file (org-edit--live-file file))
    (org-edit--at
     file heading
     (lambda ()
       (let ((has (member "live" (org-get-tags nil t))))
         (cond
          ((member turn '("working" "reopen")) (org-edit--live-working (equal turn "reopen")))
          ((equal turn "rest") (org-edit--live-rest))
          ((and (equal turn "on") (not has))
           (unless (equal (org-dispatch-heading-state) "WORK") (error "only a WORK task is live"))
           (org-toggle-tag "live" 'on))
          ((and (equal turn "off") has) (org-toggle-tag "live" 'off)))))
     t)
    (princ "ok\n")))

;; June's withdrawal of a question the user has already settled elsewhere, or
;; that work he directed made moot: the task stays LOOK, ready for review.
(defun org-edit-withdraw-question ()
  "Withdraw the question a LOOK task puts to the user: JSON with revision,
request and note.  Removes ASKED and records the note in LOGBOOK under the
dispatcher lock, keeping state, ID, planning, agents and history."
  (pcase-let* ((`(,file ,heading ,json) (org-edit--args 3 "withdraw-question FILE id:UUID JSON"))
               (spec (json-parse-string json :object-type 'plist))
               (revision (plist-get spec :revision)) (request (plist-get spec :request))
               (note (plist-get spec :note))
               (create-lockfiles t) (file-precious-flag t) (result nil)
               (done nil) (org-edit--receipt nil))
    (cl-loop for (key _value) on spec by #'cddr do
             (unless (memq key '(:revision :request :note))
               (error "unknown withdraw-question field %s" key)))
    (unless (and (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" heading)
                 (stringp revision) (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)
                 (stringp request) (not (string-empty-p request))
                 (stringp note) (not (string-empty-p (string-trim note)))
                 (not (string-match-p "[\n\r]" (concat request note))))
      (error "withdraw-question needs id:UUID, revision SHA256, request and one-line note"))
    (when (org-edit--worker-p) (error "only June withdraws a question, not a coding worker"))
    (setq file (org-edit--live-file file))
    (setq done (org-edit--replayed "withdraw-question" file request))
    (org-edit--at
     file heading
     (lambda ()
       (let ((replay (or done (equal request (org-entry-get nil "JUNE_WITHDRAW")))))
         (unless replay
           (unless (equal (org-dispatch-heading-state) "LOOK")
             (error "only a LOOK task's question can be withdrawn; found %s"
                    (or (org-dispatch-heading-state) "no state")))
           (unless (org-entry-get nil "ASKED") (error "the task asks nothing"))
           (unless (equal revision (secure-hash 'sha256 (encode-coding-string
                                   (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)) 'utf-8)))
             (error "task revision changed; read the whole task again"))
           (org-entry-delete nil "ASKED")
           (org-entry-delete nil "JUNE_WITHDRAW")
           (org-edit--applied :id (org-entry-get nil "ID"))
           (org-dispatch--say "June"
             (format "Withdrew the question. %s" (string-trim note))))
         (setq result `((id . ,(org-entry-get nil "ID")) (state . ,(or (org-dispatch-heading-state) :null))
                        (written . ,(if replay :false t)))))) t)
    (princ (concat (org-dispatch--json result) "\n"))))

(defun org-edit-update-task ()
  "Update a task's title and/or Scope, keeping state, planning and history.
SPEC is JSON with revision, request, note and optional title and scope.
The wrapper holds the launch lock. Replays find the receipt even after a rename."
  (pcase-let* ((`(,file ,heading ,json) (org-edit--args 3 "update-task FILE HEADING JSON"))
               (spec (json-parse-string json :object-type 'plist :null-object nil :false-object :false))
               (revision (plist-get spec :revision)) (request (plist-get spec :request))
               (note (plist-get spec :note)) (title (plist-get spec :title))
               (scope (plist-get spec :scope))
               (fingerprint (secure-hash 'sha256 (json-serialize
                             (list :title title :scope scope :note note))))
               (receipt (org-dispatch--json (list :request request :hash fingerprint)))
               (create-lockfiles t) (file-precious-flag t)
               (agenda nil) (replay-selector nil) (result nil)
               (done nil) (org-edit--receipt nil))
    (cl-loop for (key _value) on spec by #'cddr do
             (unless (memq key '(:revision :request :note :title :scope))
               (error "unknown update-task field %s" key)))
    (unless (and (stringp revision) (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)
                 (stringp request) (not (string-empty-p request))
                 (stringp note) (not (string-empty-p (string-trim note)))
                 (not (string-match-p "[\n\r]" (concat request note)))
                 (or (plist-member spec :title) (plist-member spec :scope)))
      (error "update-task needs revision SHA256, request, one-line note and title and/or scope"))
    (when (plist-member spec :title)
      (unless (and (stringp title) (not (string-empty-p title)) (equal title (string-trim title))
                   (not (string-match-p "[[:cntrl:]]" title))
                   ;; "Look into it" is a title; "LOOK into it" carries a state.
                   (let ((case-fold-search nil))
                     (not (string-match-p (concat "\\`\\(?:\\*+\\|\\[#[^]]+\\]\\|" org-dispatch--state-pattern "\\)\\(?:[ \t]\\|\\'\\)") title)))
                   (not (string-match-p "[ \t]+:[[:alnum:]_@#%:]+:\\'" title)))
        (error "title must be one line without keyword, priority, stars or tags")))
    (when (plist-member spec :scope)
      (unless (and (stringp scope) (not (string-empty-p (string-trim scope)))
                   (not (string-match-p "\r" scope))
                   (not (string-match-p "^\\*+[ \t]\\|^[ \t]*:[[:alnum:]_@#%]+:[ \t]*$\\|^[ \t]*\\(?:SCHEDULED\\|DEADLINE\\|CLOSED\\):\\|^[ \t]*#\\+" scope)))
        (error "scope must be prose or lists, without headings, drawers, planning or directives"))
      (setq scope (string-trim scope)))
    (setq file (file-truename file))
    (when (or (member (file-name-nondirectory file) '("asana.org" "inbox.org"))
              (org-dispatch-shelved-p file)
              (not (file-in-directory-p file (org-dispatch--org-root))))
      (error "not a writable live Org file: %s" file))
    (setq agenda (mapcar #'file-truename (org-dispatch--agenda-files)))
    (unless (member file agenda)
      (error "not an agenda file: %s" file))
    (when (directory-files (file-name-directory file) nil
                           (concat "\\`" (regexp-quote (file-name-base file)) "\\.sync-conflict-.*\\.org\\'"))
      (error "resolve the file's Syncthing conflict copies first"))
    ;; A title is not a stable selector after renaming. Locate this request's
    ;; receipt before resolving the original selector, without writing anything:
    ;; in the ledger, else in a drawer, where it was kept before.
    (setq done (org-edit--replayed "update-task" file request fingerprint))
    (when done (setq replay-selector (concat "id:" (plist-get done :id))))
    (with-temp-buffer
      (insert-file-contents file)
      (org-mode)
      (org-map-entries
       (lambda ()
         (when-let* ((old (org-entry-get nil "JUNE_TASK_EDIT")))
           (when (equal request (plist-get (json-parse-string old :object-type 'plist) :request))
             (when (and replay-selector (not done)) (error "duplicate task edit receipt"))
             (unless (equal old receipt) (error "request key reused with different content"))
             (unless done (setq replay-selector (concat "id:" (org-entry-get nil "ID")))))))))
    (org-edit--at
     file (or replay-selector heading)
     (lambda ()
       (let ((replay (or done (equal receipt (org-entry-get nil "JUNE_TASK_EDIT")))))
         (unless replay
           (unless (equal revision (secure-hash 'sha256 (encode-coding-string
                    (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)) 'utf-8)))
             (error "task revision changed; read the whole task again"))
           ;; A queued AUTO task may take a new title under this lock (its start moves through
           ;; reschedule-task), but not new Scope, which would change the work it was queued for.
           (unless (or (member (org-dispatch-heading-state) (cons nil (org-dispatch-task-states "resumable")))
                       (and (equal (org-dispatch-heading-state) "AUTO") (not (plist-member spec :scope))))
             (error "only plain, TODO, HOLD or LOOK tasks can be updated, and queued AUTO tasks only renamed; pause a queued task with pause-task to change its Scope; never active work"))
           (when (org-dispatch--in-loop-p)
             (error "task has a review contract; ask Jon before changing scope"))
           (when-let* ((host (org-entry-get nil "HOST")))
             (unless (or (equal host org-dispatch-host) (org-edit--owner-checked-p host))
               (error "update on the task's dispatcher host")))
           (when-let* ((id (org-entry-get nil "ID")))
             (let ((matches 0))
               (dolist (path agenda)
                 (with-temp-buffer
                   (insert-file-contents path)
                   (org-mode)
                   (org-map-entries (lambda () (when (equal id (org-entry-get nil "ID")) (cl-incf matches))))))
               (unless (= matches 1) (error "duplicate task ID")))
             (org-dispatch--check-stopped-task)
             (let ((state-file (org-dispatch--state-file id)))
               (when (file-exists-p state-file)
                 (let ((state (with-temp-buffer (insert-file-contents state-file)
                                               (json-parse-buffer :object-type 'plist))))
                   (unless (member (plist-get state :status) '("finished" "stopped"))
                     (error "task has active or uncertain dispatcher state; inspect before editing"))))))
           ;; Check every linked session, including links outside :SESSIONS:.
           ;; This confirms settlement/exit only; it sends no terminal input.
           (let ((text (org-dispatch--subtree-text)) (offset 0))
             (while (string-match (concat "herdr:\\([^/]+\\)/\\([^:]+\\):\\(" org-dispatch-session-re "\\)") text offset)
               (let ((host (match-string 1 text)) (agent (match-string 2 text)) (session (match-string 3 text)))
                 (setq offset (match-end 0))
                 (unless (org-edit--owner-checked-p host)
                   (unless (equal host org-dispatch-host) (error "remote session needs its host's coordinator"))
                   (org-dispatch--confirm-settled (list :session session :agent agent))))))
           (let ((old-title (org-get-heading t t t t)) old-scope
                 (start (point-marker)) (sections 0))
             (when scope
               (save-excursion
                 (let ((end (save-excursion (org-end-of-subtree t t) (point)))
                       (stars (org-dispatch--section-stars)))
                   (while (re-search-forward (format "^%s Scope[ \t]*$" (regexp-quote stars)) end t)
                     (cl-incf sections))))
               (when (> sections 1) (error "multiple Scope sections; reconcile them first"))
               (let ((section (org-dispatch--section-bounds "Scope"))
                     (stars (org-dispatch--section-stars)))
                 (save-excursion
                   (let ((end (if section (cdr section)
                                (save-excursion (outline-next-heading) (point)))))
                     (if section
                         (progn (goto-char (car section)) (forward-line 1))
                       ;; Legacy manual tasks keep their scope directly under the
                       ;; task. Replace that prose with a direct Scope section
                       ;; ahead of the child sections, so approvals can bind to it.
                       ;; Preserve metadata and all child sections. With no body,
                       ;; the metadata ends at the next heading.
                       (org-end-of-meta-data t)
                       (goto-char (min (point) end)))
                     (setq old-scope (buffer-substring-no-properties (point) end))
                     (when (string-match-p "^\\*+[ \t]\\|^[ \t]*:[[:alnum:]_@#%]+:[ \t]*$\\|^[ \t]*\\(?:SCHEDULED\\|DEADLINE\\|CLOSED\\):\\|^[ \t]*#\\+" old-scope)
                       (error "Scope contains structure; reconcile it before replacing prose"))
                     (delete-region (point) end)
                     (unless section
                       (unless (bolp) (insert "\n"))
                       (insert stars " Scope\n"))
                     (insert scope "\n" (if (eobp) "" "\n"))))))
             (goto-char start)
             (when title (org-edit-headline title))
             (org-id-get-create)
             (org-entry-delete nil "JUNE_TASK_EDIT")
             (org-edit--applied :id (org-entry-get nil "ID"))
             (org-dispatch--say "June"
               (concat note " Previous content (JSON): "
                       (org-dispatch--json (append (when title (list :title old-title))
                                                   (when scope (list :scope old-scope)))))
               t)
             (set-marker start nil)))
         (setq result `((id . ,(org-entry-get nil "ID")) (title . ,(org-get-heading t t t t))
                        (state . ,(org-dispatch-heading-state)) (written . ,(if replay :false t)))))) t)
    (princ (concat (org-dispatch--json result) "\n"))))

(defun org-edit--check-queued (file revision verb)
  "Refuse unless the entry at point is a queued, unclaimed AUTO task this host may edit.
FILE is its true name and REVISION the caller's read. VERB names the edit in errors.
The wrapper holds the dispatcher lock, so no local run can claim it meanwhile."
  (let ((id (org-entry-get nil "ID"))
        (state (org-dispatch-heading-state))
        (text (org-dispatch--subtree-text)))
    (unless (equal state "AUTO") (error "only an AUTO task can take %s-task; found %s" verb state))
    (unless (equal revision (secure-hash 'sha256 (encode-coding-string
                            (replace-regexp-in-string "\n+\\'" "" text) 'utf-8)))
      (error "task revision changed; read the whole task again"))
    (let* ((agenda (mapcar #'file-truename (org-dispatch--agenda-files t)))
           (node (gethash id (org-dispatch--dependency-index (org-dispatch--lookup-files agenda))))
           (task (org-dispatch--task)))
      (unless (and (member file agenda) (equal file (plist-get node :file)))
        (error "%s-task needs a unique task ID in a live agenda file" verb))
      (unless (and (or (equal (plist-get task :host) org-dispatch-host)
                       (org-edit--owner-checked-p (plist-get task :host)))
                   (not (plist-get task :problem)))
        (error "%s on the task's dispatcher host with valid dispatch settings" verb))
      (when (plist-get task :review-loop) (error "task has a review contract; ask Jon before you %s it" verb)))
    (org-dispatch--check-stopped-task)
    (let ((state-file (org-dispatch--state-file id)))
      (when (file-exists-p state-file)
        (let ((receipt (with-temp-buffer (insert-file-contents state-file)
                                         (json-parse-buffer :object-type 'plist))))
          (unless (member (plist-get receipt :status) '("finished" "stopped"))
            (error "task has active or uncertain dispatcher state; inspect before you %s it" verb)))))
    ;; Check historical links too. A remote session cannot be checked under this host's lock unless bot checked it.
    (let ((offset 0))
      (while (string-match (concat "herdr:\\([^/ \n]+\\)/\\([^: \n]+\\):\\(" org-dispatch-session-re "\\)") text offset)
        (let ((host (match-string 1 text)) (agent (match-string 2 text)) (session (match-string 3 text)))
          (setq offset (match-end 0))
          (unless (org-edit--owner-checked-p host)
            (unless (equal host org-dispatch-host) (error "remote session needs its host's coordinator"))
            (org-dispatch--confirm-settled (list :session session :agent agent))))))))

(defun org-edit--live-file (file)
  "FILE's true name, refusing files June must not edit and unresolved conflict copies."
  (setq file (file-truename file))
  (when (or (member (file-name-nondirectory file) '("asana.org" "inbox.org"))
            (org-dispatch-shelved-p file)
            (not (file-in-directory-p file (org-dispatch--org-root))))
    (error "not a writable live Org file: %s" file))
  (when (directory-files (file-name-directory file) nil
                         (concat "\\`" (regexp-quote (file-name-base file)) "\\.sync-conflict-.*\\.org\\'"))
    (error "resolve the file's Syncthing conflict copies first"))
  file)

(defun org-edit--retire-sessions ()
  "Keep the task's linked sessions from receiving work again.
The dispatcher resumes the newest linked session of the chosen harness, so a
new worker would otherwise reopen another clanker's session. They stay linked."
  (let ((text (or (org-dispatch--sessions-text) "")) (start 0) sessions)
    (while (string-match (concat "herdr:[^/ \n]+/[^: \n]+:\\(" org-dispatch-session-re "\\)") text start)
      (push (match-string 1 text) sessions)
      (setq start (match-end 0)))
    (when sessions
      (org-entry-put nil "JUNE_STOP_SESSIONS"
        (string-join (delete-dups (append (split-string (or (org-entry-get nil "JUNE_STOP_SESSIONS") ""))
                                          (nreverse sessions))) " ")))))

(defun org-edit-reassign-task ()
  "Change who runs a queued AUTO task: JSON with revision, request, note and agents.
Writes AGENTS in place of AGENT under the dispatcher lock, appends the change to
LOGBOOK, and keeps state, ID, planning, prerequisites, permissions and history."
  (pcase-let* ((`(,file ,heading ,json) (org-edit--args 3 "reassign-task FILE id:UUID JSON"))
               (spec (json-parse-string json :object-type 'plist :array-type 'list))
               (revision (plist-get spec :revision)) (request (plist-get spec :request))
               (note (plist-get spec :note)) (agents (plist-get spec :agents))
               (create-lockfiles t) (file-precious-flag t) (result nil)
               (done nil) (org-edit--receipt nil))
    (cl-loop for (key _value) on spec by #'cddr do
             (unless (memq key '(:revision :request :note :agents))
               (error "unknown reassign-task field %s" key)))
    (unless (and (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" heading)
                 (stringp revision) (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)
                 (stringp request) (not (string-empty-p request))
                 (stringp note) (not (string-empty-p (string-trim note)))
                 (not (string-match-p "[\n\r]" (concat request note)))
                 (consp agents) (seq-every-p #'stringp agents))
      (error "reassign-task needs id:UUID, revision SHA256, request, one-line note and agents"))
    (unless (equal agents (delete-dups (copy-sequence agents)))
      (error "agents names each agent once"))
    (let ((known (append org-dispatch-launchable (org-edit--clanker-slugs))))
      (dolist (agent agents)
        (unless (member agent known) (error "unknown agent %s" agent))))
    (setq file (org-edit--live-file file))
    (setq done (org-edit--replayed "reassign-task" file request))
    (org-edit--at
     file heading
     (lambda ()
       (let ((old (or (org-entry-get nil "AGENTS") (org-entry-get nil "AGENT")))
             (replay (or done (equal request (org-entry-get nil "JUNE_REASSIGN")))))
         (unless replay
           (org-edit--check-queued file revision "reassign")
           ;; AGENTS wins over AGENT in the dispatcher; drop AGENT so the drawer
           ;; says one thing, as a newly queued roster task does.
           (org-entry-put nil "AGENTS" (string-join agents " "))
           (org-entry-delete nil "AGENT")
           (org-edit--retire-sessions)
           (org-entry-delete nil "JUNE_REASSIGN")
           (org-edit--applied :id (org-entry-get nil "ID"))
           (org-dispatch--say "June"
             (format "Reassigned from %s to %s. %s" (or old "the default agent") (string-join agents " ") note)))
         (setq result `((id . ,(org-entry-get nil "ID")) (state . ,(or (org-dispatch-heading-state) :null))
                        (agents . ,(vconcat (split-string (or (org-entry-get nil "AGENTS") ""))))
                        (scheduled . ,(or (org-entry-get nil "SCHEDULED") :null))
                        (written . ,(if replay :false t)))))) t)
    (princ (concat (org-dispatch--json result) "\n"))))

;; A queued task's Scope and permissions change only at HOLD, through update-task and resume.
(defun org-edit-pause-task ()
  "Park a queued, unclaimed AUTO task at HOLD: JSON with revision, request and note.
Keeps ID, SCHEDULED, agents, prerequisites, approvals and history, and appends the
reason to LOGBOOK, so June can amend the task and resume it herself."
  (pcase-let* ((`(,file ,heading ,json) (org-edit--args 3 "pause-task FILE id:UUID JSON"))
               (spec (json-parse-string json :object-type 'plist))
               (revision (plist-get spec :revision)) (request (plist-get spec :request))
               (note (plist-get spec :note))
               (create-lockfiles t) (file-precious-flag t) (result nil)
               (done nil) (org-edit--receipt nil))
    (cl-loop for (key _value) on spec by #'cddr do
             (unless (memq key '(:revision :request :note))
               (error "unknown pause-task field %s" key)))
    (unless (and (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" heading)
                 (stringp revision) (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)
                 (stringp request) (not (string-empty-p request))
                 (stringp note) (not (string-empty-p (string-trim note)))
                 (not (string-match-p "[\n\r]" (concat request note))))
      (error "pause-task needs id:UUID, revision SHA256, request and one-line note"))
    (setq file (org-edit--live-file file))
    (setq done (org-edit--replayed "pause-task" file request))
    (org-edit--at
     file heading
     (lambda ()
       (let ((replay (or done (equal request (org-entry-get nil "JUNE_PAUSE")))))
         (unless replay
           (org-edit--check-queued file revision "pause")
           (org-todo "HOLD")
           (org-entry-delete nil "JUNE_PAUSE")
           (org-edit--applied :id (org-entry-get nil "ID"))
           (org-dispatch--say "June"
             (format "Paused the queued task at HOLD before it started. %s Re-read Scope and LOGBOOK before resuming." note)))
         (setq result `((id . ,(org-entry-get nil "ID")) (state . ,(or (org-dispatch-heading-state) :null))
                        (scheduled . ,(or (org-entry-get nil "SCHEDULED") :null))
                        (written . ,(if replay :false t)))))) t)
    (princ (concat (org-dispatch--json result) "\n"))))

(defun org-edit-reschedule-task ()
  "Correct an AUTO start with a revision, request and note in JSON.
With who, the user's own name, the LOGBOOK entry is theirs rather than June's.
The wrapper holds the dispatcher lock through validation and the atomic save."
  (pcase-let* ((`(,file ,heading ,when ,json) (org-edit--args 4 "reschedule-task FILE id:UUID WHEN JSON"))
               (spec (json-parse-string json :object-type 'plist))
               (revision (plist-get spec :revision)) (request (plist-get spec :request))
               (note (plist-get spec :note)) (who (plist-get spec :who))
               (date "[0-9]\\{4\\}-[0-9]\\{2\\}-[0-9]\\{2\\}")
               (clock "\\(?:[01][0-9]\\|2[0-3]\\):[0-5][0-9]")
               (create-lockfiles t) (file-precious-flag t) (result nil)
               (done nil) (org-edit--receipt nil))
    (unless (and (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" heading)
                 (stringp revision) (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision)
                 (stringp request) (not (string-empty-p request))
                 (stringp note) (not (string-empty-p (string-trim note)))
                 (not (string-match-p "[\n\r]" (concat request note))))
      (error "reschedule-task needs id:UUID, revision SHA256, request and one-line note"))
    (when who
      (unless (org-edit--user-name-p who) (error "who needs the user's own name"))
      (when (org-edit--worker-p) (error "who is the user's, not a coding worker's")))
    (unless (string-match-p (concat "\\`" date "\\(?: " clock "\\)?\\'") when)
      (error "use a future date in the Org zone as YYYY-MM-DD or YYYY-MM-DD HH:MM"))
    (setq file (org-edit--live-file file))
    (setq done (org-edit--replayed "reschedule-task" file request))
    (org-edit--at
     file heading
     (lambda ()
       (let* ((id (org-entry-get nil "ID"))
              (state (org-dispatch-heading-state))
              (old (org-entry-get nil "SCHEDULED"))
              (replay (or done (equal request (org-entry-get nil "JUNE_RESCHEDULE")))))
         (unless replay
           (when (and (equal state "AUTO") old
                      (not (string-match-p (concat "\\`<" date "\\(?: [[:alpha:]]+\\)?\\(?: " clock "\\)?>\\'") old)))
             (error "existing SCHEDULED is not a plain start; keep its range or cookies for Jon to edit"))
           (org-edit--check-queued file revision "reschedule")
           (let* ((stamp (org-edit--stamp when)) (time (org-dispatch--stamp-time stamp)))
             (unless (equal when (format-time-string (if (string-search " " when) "%F %R" "%F") time))
               (error "%s does not occur in the Org zone" when))
             (unless (time-less-p (current-time) time)
               (error "start must still be in the future in the Org zone; read again and ask for a new time"))
             (org-add-planning-info 'scheduled stamp)
             (org-back-to-heading t)
             (org-entry-delete nil "JUNE_RESCHEDULE")
             (org-edit--applied :id (org-entry-get nil "ID"))
             (org-dispatch--say (or who "June")
               (format "Rescheduled from %s to %s. %s" (or old "no scheduled start") stamp note))))
         (setq result `((id . ,id) (state . ,(or state :null)) (scheduled . ,(or (org-entry-get nil "SCHEDULED") :null))
                        (written . ,(if replay :false t)))))) t)
    (princ (concat (org-dispatch--json result) "\n"))))

(defun org-edit--planning (keyword usage)
  "Set or remove the KEYWORD planning date: FILE HEADING WHEN, or none."
  (pcase-let ((`(,file ,heading ,when) (org-edit--args 3 usage)))
    (org-edit--at file heading
                  (lambda ()
                    (when (and (equal keyword "SCHEDULED") (equal (org-dispatch-heading-state) "AUTO"))
                      (error "use reschedule-task to change a queued AUTO start"))
                    (if (equal (downcase when) "none")
                        (org-add-planning-info nil nil (intern (downcase keyword)))
                      ;; org-entry-get reads only the first day of a <...>--<...> range; a new date would drop the rest.
                      (save-excursion
                        (org-back-to-heading t)
                        (forward-line 1)
                        (when (and (looking-at-p org-planning-line-re)
                                   (re-search-forward (concat (regexp-quote keyword) ": *<[^>\n]*>--<") (line-end-position) t))
                          (error "%s is a range of days, which a new date would drop; change it in Emacs" keyword)))
                      (let ((stamp (org-edit--kept-stamp (org-edit--stamp when) (org-entry-get nil keyword))))
                        ;; A string keeps the time and cookies. Not org-entry-put: in Org 9.8
                        ;; it writes DEADLINE after the next heading when this one has no body.
                        (funcall (if (equal keyword "SCHEDULED") #'org-schedule #'org-deadline) nil stamp)
                        (org-edit--settle-planning keyword stamp)))))))

(defun org-edit--stamp-parts (stamp)
  "STAMP's date, time, range end and cookies, as (DATE TIME END COOKIES OTHER).
A habit's repeater, such as .+1d/3d, is a cookie; OTHER holds any word past the
weekday that is none of these."
  (let ((words (split-string (string-trim stamp "[<[]" "[]>]")))
        date time end cookies other)
    (setq date (pop words))
    (when (and words (string-match-p "\\`[[:alpha:]]+\\.?\\'" (car words))) (pop words))
    (dolist (word words)
      (cond ((string-match org-edit--time-re word)
             (setq time (match-string 1 word) end (match-string 2 word)))
            ((or (string-match-p org-edit--cookie-re word)
                 (string-match-p "\\`[.+]?\\+[0-9]+[hdwmy]/[0-9]+[hdwmy]\\'" word))
             (push word cookies))
            (t (push word other))))
    (list date time end (nreverse cookies) (nreverse other))))

(defun org-edit--minutes (clock)
  (+ (* 60 (string-to-number clock)) (string-to-number (substring clock (1+ (string-search ":" clock))))))

(defun org-edit--kept-stamp (stamp old)
  "STAMP, keeping what OLD, the stamp it replaces, had that STAMP does not say.
A STAMP without cookies keeps OLD's repeater, warning and delay cookies, as Org
keeps a repeater, but all of them, --2d too. A start time without an end keeps
OLD's range length, so a day or a start moves and 09:00-10:30 stays 90 minutes;
a range that would run past midnight is refused. A STAMP without a time stays
without one, as a date alone means."
  (if (not old)
      stamp
    (pcase-let ((`(,date ,time ,end ,cookies) (org-edit--stamp-parts stamp))
                (`(,_ ,old-time ,old-end ,old-cookies ,other) (org-edit--stamp-parts old)))
      ;; Something this cannot carry over, such as a date range, is refused rather than dropped.
      (when other
        (error "%s holds %s, which a new date would drop; change it in Emacs" old (string-join other " ")))
      (when (and time (not end) old-time old-end)
        (let ((at (+ (org-edit--minutes time) (- (org-edit--minutes old-end) (org-edit--minutes old-time)))))
          (unless (< 0 at (* 24 60))
            (error "%s keeping the length of %s would end past midnight; give the range, such as %s-23:59" time
                   (concat old-time "-" old-end) time))
          (setq end (format "%02d:%02d" (/ at 60) (% at 60)))))
      (unless cookies (setq cookies old-cookies))
      (format "<%s %s%s%s%s>" date (format-time-string "%a" (org-time-string-to-time date))
              (if time (concat " " time) "")
              (if end (concat "-" end) "")
              (mapconcat (lambda (c) (concat " " c)) cookies "")))))

(defun org-edit--settle-planning (keyword stamp)
  "Make KEYWORD's planning stamp read STAMP exactly, or fail.
Org 9.8 keeps only a repeater and one single-dash cookie after it, so it drops
the --2d in <... +1w --2d>; this writes the rest back on the planning line."
  (let ((written (org-entry-get nil keyword)))
    (unless (equal written stamp)
      (save-excursion
        (org-back-to-heading t)
        (forward-line 1)
        (when (and written (looking-at-p org-planning-line-re)
                   (re-search-forward (concat (regexp-quote keyword) ": *\\(" (regexp-quote written) "\\)")
                                      (line-end-position) t))
          (replace-match stamp t t nil 1)))
      (unless (equal (org-entry-get nil keyword) stamp)
        (let ((got (org-entry-get nil keyword)))
          ;; Unsaved: the buffer is dropped without writing the file.
          (set-buffer-modified-p nil)
          (error "Org wrote %s %s, not %s; the file is unchanged" keyword got stamp))))))

(defun org-edit-schedule ()
  (org-edit--planning "SCHEDULED" "schedule FILE HEADING WHEN|none"))

(defun org-edit-deadline ()
  (org-edit--planning "DEADLINE" "deadline FILE HEADING WHEN|none"))

(defun org-edit-id ()
  "Give HEADING in FILE an ID, as org-id writes it, unless it has one; print the ID."
  (pcase-let ((`(,file ,heading) (org-edit--args 2 "id FILE HEADING")))
    (let (id)
      (org-edit--at file heading (lambda () (setq id (org-id-get-create))) t)
      (princ (concat id "\n")))))

(defun org-edit-session ()
  "Record LINK, the calling agent's link from `herdr-link stamp', in HEADING's
:SESSIONS: drawer unless that session is listed there already; print LINK.
The org-edit script stamps the link and passes it here."
  (pcase-let ((`(,file ,heading ,link) (org-edit--args 3 "session FILE HEADING [ROLE]")))
    (unless (string-match (concat "\\`\\[\\[\\(herdr:[a-z0-9-]+/[a-z]+:" org-dispatch-session-re "\\)"
                                  "@[A-Za-z0-9:]+\\]\\[[^]\n]+\\]\\]\\'")
                          link)
      (error "not a herdr-link stamp link: %s" link))
    (let ((session (match-string 1 link)))
      (org-edit--at file heading
                    (lambda ()
                      (unless (string-search session (or (org-dispatch--sessions-text) ""))
                        (org-dispatch--add-session (concat "- " link))))
                    t)
      (princ (concat link "\n")))))

(defun org-edit-date ()
  "Print the active timestamp for WHEN."
  (princ (concat (org-edit--stamp (car (org-edit--args 1 "date WHEN"))) "\n")))

(defalias 'org-edit-plan #'org-dispatch-plan)

;;; Archive

;; The user's archive, trash and restore from June's desk, and the nightly upkeep of both. A DONE task moves to the
;; archive.org beside its file, as the user's Emacs archives (`org-archive-location' "archive.org::", no file header);
;; a task in any state the user discards moves the same way to the trash.org beside it. Each night `rotate' moves what
;; archive.org holds from months before this one into archive/YYYY-MM.org beside it, so archive.org keeps the current
;; month and no file grows without end; a month file exists only once something archived in that month moves into it.
;; `purge' deletes trash entries past their days. Restore takes a task back from any of the three.

(require 'org-archive)

(defun org-edit--live-or-error (file)
  "Error unless FILE is a live Org file the user's desk may change. Archive,
trash and restore are the user's own, so his inbox.org is one (Jon,
2026-12-18: Delete on an inbox task); asana.org is not, since its sync
writes every open task back."
  (when (or (equal (file-name-nondirectory file) "asana.org")
            (org-dispatch-shelved-p file)
            (org-edit--protected-p file))
    (error "not a writable live Org file: %s" file)))

(defun org-edit--month-file-p (file)
  "Non-nil when FILE is a month's archive, archive/YYYY-MM.org."
  (string-match-p "/archive/[0-9]\\{4\\}-[0-9]\\{2\\}\\.org\\'" file))

(defun org-edit--shelve (file heading shelf check)
  "Move FILE HEADING to SHELF (archive.org or trash.org) beside FILE, with
Org's ARCHIVE_ context and its state unchanged. CHECK runs at the heading
first and errors to refuse. Prints the heading."
  (setq file (file-truename file))
  (org-edit--live-or-error file)
  (let* ((org-archive-location (concat shelf "::"))
         (org-archive-file-header-format nil)
         (org-archive-mark-done nil)
         (org-archive-subtree-save-file-p nil)
         (org-loop-over-headlines-in-active-region nil)
         (create-lockfiles t) (file-precious-flag t)
         (target (find-file-noselect (expand-file-name shelf (file-name-directory file)) t))
         printed)
    (unwind-protect
        (progn
          (org-edit--at
           file heading
           (lambda ()
             (org-back-to-heading t)
             (funcall check)
             (setq printed (buffer-substring-no-properties (line-beginning-position) (line-end-position)))
             (with-current-buffer target
               (when (and buffer-file-name (file-exists-p buffer-file-name) (not (verify-visited-file-modtime)))
                 (error "%s changed on disk; read it again before retrying" buffer-file-name)))
             (org-archive-subtree)
             ;; The shelf is written first: a failed save of the file leaves the task in both, never in neither.
             (with-current-buffer target (save-buffer)))
           t)
          (princ (concat printed "\n")))
      (kill-buffer target))))

(defun org-edit-archive ()
  "Move FILE HEADING, a DONE task with no open task under it, to archive.org
beside FILE, with Org's ARCHIVE_ context. Prints the heading."
  (pcase-let ((`(,file ,heading) (org-edit--args 2 "archive FILE HEADING")))
    (when (org-edit--worker-p) (error "archiving is the user's, not a coding worker's"))
    (org-edit--shelve
     file heading "archive.org"
     (lambda ()
       (unless (equal (org-dispatch-heading-state) "DONE")
         (error "only a DONE task is archived; this one is %s" (or (org-dispatch-heading-state) "without a state")))
       (let ((end (save-excursion (org-end-of-subtree t t))))
         (save-excursion
           (forward-line 1)
           (while (re-search-forward org-heading-regexp end t)
             (when (member (org-dispatch-heading-state) org-not-done-keywords)
               (error "%s under it is still open; finish or move it first" (org-get-heading t t t t))))))))))

(defun org-edit-trash ()
  "Move FILE HEADING, a task in any state, to trash.org beside FILE, with
Org's ARCHIVE_ context: the user's delete. `org-edit purge' removes it once
its days have passed; until then restore brings it back. Refuses a task, or
one under it, that an agent is still on (:live:). Prints the heading."
  (pcase-let ((`(,file ,heading) (org-edit--args 2 "trash FILE HEADING")))
    (when (org-edit--worker-p) (error "deleting is the user's, not a coding worker's"))
    (org-edit--shelve
     file heading "trash.org"
     (lambda ()
       (let ((end (save-excursion (org-end-of-subtree t t))))
         (save-excursion
           (while (progn
                    (when (and (equal (org-dispatch-heading-state) "WORK") (member "live" (org-get-tags nil t)))
                      (error "%s has an agent on it; stop it first" (org-get-heading t t t t)))
                    (and (outline-next-heading) (< (point) end))))))))))

(defun org-edit--shelf-home (shelf)
  "The folder whose files SHELF holds tasks from, or nil when SHELF is not
an archive.org, a trash.org, or a month's archive."
  (cond ((member (file-name-nondirectory shelf) '("archive.org" "trash.org")) (file-name-directory shelf))
        ((org-edit--month-file-p shelf) (file-name-directory (directory-file-name (file-name-directory shelf))))))

(defun org-edit--save-or-drop ()
  "Save this shelf, or delete it when it is a trash.org or month file
left with no heading: those exist only while they hold something."
  (if (and (or (equal (file-name-nondirectory buffer-file-name) "trash.org")
               (org-edit--month-file-p buffer-file-name))
           (save-excursion (goto-char (point-min)) (not (re-search-forward org-outline-regexp-bol nil t))))
      (progn (set-buffer-modified-p nil) (delete-file buffer-file-name))
    (save-buffer)))

(defun org-edit-restore ()
  "Move ARCHIVE HEADING, a task in an archive.org, a month's archive or a
trash.org, back to the file it came from (its ARCHIVE_FILE, in the folder
the shelf serves): as the last child of its old parent when that is one
heading there, else first after the file's preamble. Its ARCHIVE_
properties go; its state stays. Prints the heading."
  (pcase-let ((`(,archive ,heading) (org-edit--args 2 "restore ARCHIVE HEADING")))
    (when (org-edit--worker-p) (error "restoring is the user's, not a coding worker's"))
    (setq archive (file-truename archive))
    (let ((home (org-edit--shelf-home archive)))
      (unless (and home (file-regular-p archive))
        (error "restore takes a task from an archive.org, archive/YYYY-MM.org or trash.org"))
      (let ((buffer (find-file-noselect archive t)) (create-lockfiles t) (file-precious-flag t) printed)
        (unwind-protect
            (with-current-buffer buffer
              (org-mode)
              (let ((found (org-edit--headings heading)))
                (cond ((null found) (error "no heading %S in %s" heading archive))
                      ((cdr found) (error "%d headings %S in %s; give its id:" (length found) heading archive)))
                (goto-char (car found))
                (org-back-to-heading t)
                (let* ((from (org-entry-get nil "ARCHIVE_FILE"))
                       (olpath (org-entry-get nil "ARCHIVE_OLPATH"))
                       (beg (point)))
                  (unless (and from (file-regular-p from)) (error "the file it came from, %s, is gone" (or from "unnamed")))
                  (setq from (file-truename from))
                  (unless (file-equal-p (file-name-directory from) home)
                    (error "%s is not one of the files %s holds" from archive))
                  (org-edit--live-or-error from)
                  (dolist (p '("ARCHIVE_TIME" "ARCHIVE_FILE" "ARCHIVE_OLPATH" "ARCHIVE_CATEGORY" "ARCHIVE_TODO" "ARCHIVE_ITAGS"))
                    (org-entry-delete nil p))
                  (setq printed (buffer-substring-no-properties (line-beginning-position) (line-end-position)))
                  (let* ((end (save-excursion (org-end-of-subtree t t) (point)))
                         (tree (let ((text (buffer-substring-no-properties beg end)))
                                 (if (string-suffix-p "\n" text) text (concat text "\n"))))
                         (live (find-file-noselect from t)))
                    (unwind-protect
                        (with-current-buffer live
                          (org-mode)
                          (let* ((parent (and olpath (not (string-empty-p olpath))
                                              (ignore-errors (org-find-olp (split-string olpath "/") t))))
                                 (level (if parent (1+ (save-excursion (goto-char parent) (org-current-level))) 1)))
                            (goto-char (if parent
                                           (save-excursion (goto-char parent) (org-end-of-subtree t t) (point))
                                         (save-excursion (goto-char (point-min))
                                                         (if (re-search-forward org-outline-regexp-bol nil t)
                                                             (line-beginning-position) (point-max)))))
                            (unless (bolp) (insert "\n"))
                            (org-paste-subtree level tree))
                          ;; The live file first: a failed save of the shelf leaves the task in both, never in neither.
                          (save-buffer))
                      (kill-buffer live))
                    (delete-region beg end)
                    (org-edit--save-or-drop))))
              (princ (concat printed "\n")))
          (kill-buffer buffer))))))

(defun org-edit--shelves (root name)
  "Every NAME under ROOT, outside hidden and archive/ folders and conflict copies."
  (seq-remove (lambda (file) (string-search ".sync-conflict-" file))
              (directory-files-recursively
               root (concat "\\`" (regexp-quote name) "\\'") nil
               (lambda (dir)
                 (let ((name (file-name-nondirectory (directory-file-name dir))))
                   (not (or (string-prefix-p "." name) (equal name "archive"))))))))

(defun org-edit--entries ()
  "This buffer's text as (PREAMBLE . ENTRIES), each entry a first-level
subtree as (TEXT . TIME): TIME is its own ARCHIVE_TIME, or for an older run
log without one the latest inactive date in it, or nil."
  (save-excursion
    (goto-char (point-min))
    (let* ((top "^\\* ")
           (start (if (re-search-forward top nil t) (match-beginning 0) (point-max)))
           (preamble (buffer-substring-no-properties (point-min) start))
           entries)
      (goto-char start)
      (while (< (point) (point-max))
        (let* ((beg (point))
               (end (save-excursion (forward-line 1) (if (re-search-forward top nil t) (match-beginning 0) (point-max))))
               (own (save-excursion (forward-line 1) (if (re-search-forward "^\\*+ " end t) (match-beginning 0) end)))
               (time (save-excursion
                       (if (re-search-forward "^[ \t]*:ARCHIVE_TIME:[ \t]*\\(.+?\\)[ \t]*$" own t)
                           (match-string-no-properties 1)
                         (let (latest)
                           (while (re-search-forward "\\[\\([0-9]\\{4\\}-[0-9]\\{2\\}-[0-9]\\{2\\}[^]\n]*\\)\\]" end t)
                             (let ((found (match-string-no-properties 1)))
                               (when (or (null latest) (string< latest found)) (setq latest found))))
                           (and latest (string-match-p ":ARCHIVE_ID:" (buffer-substring-no-properties beg own)) latest))))))
          (push (cons (buffer-substring-no-properties beg end) time) entries)
          (goto-char end)))
      (cons preamble (nreverse entries)))))

(defun org-edit--unchanged (file text)
  "Signal an error unless FILE still holds TEXT, as read before the work.
Emacs and Syncthing write these files without the dispatcher's lock."
  (unless (equal text (org-dispatch--file-text file))
    (error "%s changed while it was read; it is left for the next run" file)))

(defun org-edit--rewrite (file text preamble entries)
  "Write PREAMBLE and the texts of ENTRIES to FILE, which held TEXT."
  (org-edit--unchanged file text)
  (let ((buffer (find-file-noselect file t)) (create-lockfiles t) (file-precious-flag t))
    (unwind-protect
        (with-current-buffer buffer
          (erase-buffer)
          (insert preamble (mapconcat #'car entries ""))
          (save-buffer))
      (kill-buffer buffer))))

(defun org-edit--maintenance-args (usage)
  "(DRY-RUN ROOT . REST) from the command line, for USAGE."
  (let* ((args (prog1 command-line-args-left (setq command-line-args-left nil)))
         (dry (and (member "--dry-run" args) t))
         (args (remove "--dry-run" args)))
    (when (member "" args) (error "usage: org-edit %s" usage))
    (list dry args)))

(defun org-edit-rotate ()
  "Move each archive.org entry archived before this month into the
archive/YYYY-MM.org of its month beside it, creating that file only for
an entry to put in it. With --dry-run, only print what would move. ROOT
defaults to the Org root."
  (pcase-let* ((`(,dry ,args) (org-edit--maintenance-args "rotate [--dry-run] [ROOT]"))
               (root (file-name-as-directory (expand-file-name (or (car args) (org-dispatch--org-root)))))
               (month (format-time-string "%Y-%m"))
               (moved 0))
    (when (cdr args) (error "usage: org-edit rotate [--dry-run] [ROOT]"))
    (dolist (file (org-edit--shelves root "archive.org"))
      (pcase-let* ((text (org-dispatch--file-text file))
                   (`(,preamble . ,entries) (with-temp-buffer (insert text) (goto-char (point-min)) (org-edit--entries)))
                   (groups nil) (kept nil))
        (dolist (entry entries)
          (let ((key (and (cdr entry) (string-match "\\`\\([0-9]\\{4\\}-[0-9]\\{2\\}\\)" (cdr entry))
                          (match-string 1 (cdr entry)))))
            (if (and key (string< key month))
                (push entry (alist-get key groups nil nil #'equal))
              (push entry kept))))
        (when groups
          (setq groups (sort groups (lambda (a b) (string< (car a) (car b)))))
          (dolist (group groups)
            (let ((target (expand-file-name (format "archive/%s.org" (car group)) (file-name-directory file)))
                  (texts (nreverse (cdr group))))
              (setq moved (+ moved (length texts)))
              (princ (format "%s%s: %d to archive/%s.org\n" (if dry "would move " "") (file-relative-name file root)
                             (length texts) (car group)))
              ;; The month files are written first: a failure leaves entries in both, never in neither.
              (unless dry
                (make-directory (file-name-directory target) t)
                (let ((buffer (find-file-noselect target t)) (create-lockfiles t) (file-precious-flag t))
                  (unwind-protect
                      (with-current-buffer buffer
                        (goto-char (point-max))
                        (unless (or (bobp) (bolp)) (insert "\n"))
                        (insert (mapconcat #'car texts ""))
                        (save-buffer))
                    (kill-buffer buffer))))))
          (unless dry (org-edit--rewrite file text preamble (nreverse kept))))))
    (princ (format "%s %d archived entries from before %s\n" (if dry "Would move" "Moved") moved month))))

(defun org-edit-purge ()
  "Delete trash.org entries trashed more than DAYS days ago, and a trash.org
left with none. With --dry-run, only print what would go. ROOT defaults to
the Org root."
  (pcase-let* ((`(,dry ,args) (org-edit--maintenance-args "purge DAYS [--dry-run] [ROOT]"))
               (days (and (car args) (string-match-p "\\`[0-9]+\\'" (car args)) (string-to-number (car args))))
               (root (file-name-as-directory (expand-file-name (or (cadr args) (org-dispatch--org-root)))))
               (purged 0))
    (unless (and days (null (cddr args))) (error "usage: org-edit purge DAYS [--dry-run] [ROOT]"))
    (let ((cutoff (time-subtract nil (days-to-time days))))
      (dolist (file (org-edit--shelves root "trash.org"))
        (pcase-let* ((text (org-dispatch--file-text file))
                   (`(,preamble . ,entries) (with-temp-buffer (insert text) (goto-char (point-min)) (org-edit--entries)))
                     (kept (seq-remove (lambda (entry)
                                         (and (cdr entry)
                                              (time-less-p (org-time-string-to-time (cdr entry)) cutoff)))
                                       entries))
                     (gone (- (length entries) (length kept))))
          (when (> gone 0)
            (setq purged (+ purged gone))
            (princ (format "%s%s: %d\n" (if dry "would purge " "") (file-relative-name file root) gone))
            (unless dry
              (if kept (org-edit--rewrite file text preamble kept)
                (org-edit--unchanged file text)
                (delete-file file)))))))
    (princ (format "%s %d trashed entries older than %d days\n" (if dry "Would purge" "Purged") purged days))))

;;; Single-writer prose CAS & remote dispatcher commands (Layer 2)

(defun org-edit--check-worker-lines (before after)
  "Refuse coding-worker patches that grant AUTO, alter protected review/deploy properties, or edit LOGBOOK/SESSIONS."
  (when (org-edit--worker-p)
    (let ((before-counts (make-hash-table :test 'equal))
          (forbidden-prop "^[ \t]*:\\(?:REVIEW\\|REVIEWER\\|REVIEW_CHECKS\\|REVIEW_HUMAN\\|REVIEW_PHASE\\|REVIEW_PARENT\\|REVIEW_COMMIT\\|REVIEW_TASK\\|DEV_REVIEW\\|LIVE_CONTENT\\|LIVE_CONTENT_SCOPE\\|SCOPED_DEPLOY\\|DEPLOY\\|JUNE_STOP_REQUEST\\|JUNE_STOPPED\\):[ \t]"))
      (dolist (line (split-string (or before "") "\n"))
        (puthash line (1+ (gethash line before-counts 0)) before-counts))
      (dolist (line (split-string after "\n"))
        (let ((n (gethash line before-counts 0)))
          (if (> n 0)
              (puthash line (1- n) before-counts)
            (let ((case-fold-search nil))
              (when (string-match-p "^\\*+ AUTO\\(?:[ \t]\\|\\'\\)" line)
                (error "coding workers cannot grant AUTO through patch; ask Jon or June")))
            (let ((case-fold-search t))
              (when (string-match-p forbidden-prop line)
                (error "coding workers cannot set review, approval, or stop properties through patch")))))))
    (let ((drawers (lambda (text)
                     (let (out in-drawer cur)
                       (dolist (line (split-string (or text "") "\n"))
                         (let ((trim (string-trim line)))
                           (cond
                            ((and (not in-drawer) (string-match-p "\\`:\\(?:LOGBOOK\\|SESSIONS\\):\\'" (upcase trim)))
                             (setq in-drawer t cur (list trim)))
                            ((and in-drawer (string-equal (upcase trim) ":END:"))
                             (push (string-join (nreverse (cons trim cur)) "\n") out)
                             (setq in-drawer nil cur nil))
                            (in-drawer (push line cur)))))
                       (nreverse out)))))
      (unless (equal (funcall drawers before) (funcall drawers after))
        (error "coding workers cannot edit :LOGBOOK: or :SESSIONS: drawers directly; use org-edit or org-dispatch finish")))))

(defun org-edit--writable-org-path (file &optional allow-missing)
  "Validate FILE is a writable live .org path under org-root with no sibling Syncthing conflicts."
  (let* ((root (file-truename (org-dispatch--org-root)))
         (expanded (expand-file-name file))
         (parent (file-name-directory expanded))
         (real-parent (if (file-directory-p parent)
                          (file-truename parent)
                        (if allow-missing
                            (let ((p (directory-file-name parent)))
                              (while (and p (not (file-directory-p p)) (not (equal p (directory-file-name p))))
                                (setq p (directory-file-name (file-name-directory p))))
                              (unless (and p (file-directory-p p)) (error "no existing ancestor directory for %s" file))
                              (let ((base (file-truename p)))
                                (unless (file-in-directory-p base root)
                                  (error "not a writable live Org file: %s" file))
                                (expand-file-name (file-relative-name parent p) base)))
                          (error "no file %s" file))))
         (target (if (file-exists-p expanded)
                     (file-truename expanded)
                   (expand-file-name (file-name-nondirectory expanded) real-parent))))
    (unless (and (file-in-directory-p target root)
                 (string-suffix-p ".org" target))
      (error "not a writable live Org file: %s" file))
    (when (or (member (file-name-nondirectory target) '("asana.org" "inbox.org"))
              (org-dispatch-shelved-p target)
              (org-edit--feed-p target)
              (org-edit--protected-p target))
      (error "not a writable live Org file: %s" target))
    (when (file-directory-p (file-name-directory target))
      (when (directory-files (file-name-directory target) nil
                             (concat "\\`" (regexp-quote (file-name-base target)) "\\.sync-conflict-.*\\.org\\'"))
        (error "resolve the file's Syncthing conflict copies first")))
    target))

(defun org-edit-set-section ()
  "Replace, append to, or create direct child SECTION inside HEADING in FILE, guarded by heading SHA-256 revision.
Args: FILE HEADING SECTION JSON ({revision, text, append?, create?})."
  (pcase-let* ((`(,file ,heading ,section ,json) (org-edit--args 4 "set-section FILE HEADING SECTION JSON"))
               (spec (json-parse-string json :object-type 'plist :null-object nil :false-object :false))
               (revision (plist-get spec :revision))
               (text (plist-get spec :text))
               (append-mode (eq (plist-get spec :append) t))
               (allow-create (not (eq (plist-get spec :create) :false)))
               (create-lockfiles t) (file-precious-flag t)
               (result nil))
    (unless (and (stringp revision) (string-match-p "\\`[0-9a-f]\\{64\\}\\'" revision))
      (error "set-section needs a 64-hex heading revision from june org read"))
    (unless (and (stringp section) (not (string-empty-p (string-trim section)))
                 (equal section (string-trim section))
                 (not (string-match-p "[\n\r*]" section)))
      (error "section must be one plain heading title without stars"))
    (unless (and (stringp text) (not (string-match-p "\r" text)))
      (error "text must be a string without CR"))
    (setq file (org-edit--writable-org-path file))
    (org-edit--at
     file heading
     (lambda ()
       (let ((before-sub (org-dispatch--subtree-text)))
         (unless (equal revision (secure-hash 'sha256 (encode-coding-string
                                  (replace-regexp-in-string "\n+\\'" "" before-sub) 'utf-8)))
           (error "heading revision changed; re-read with june org read"))
         (let* ((level (org-current-level))
                (sec-level (1+ level))
                (stars (make-string sec-level ?*))
                (body (string-trim-right text))
                (start (point-marker))
                (matches 0))
           ;; Disallow headings that would escape the section (level <= sec-level).
           (when (string-match (format "^\\*\\{1,%d\\}[ \t]" sec-level) body)
             (error "section text cannot contain headings of level %d or higher" sec-level))
           ;; Check worker restrictions on the new section text.
           (org-edit--check-worker-lines "" body)
           (save-excursion
             (let ((end (save-excursion (org-end-of-subtree t t) (point))))
               (while (re-search-forward (format "^%s %s[ \t]*$" (regexp-quote stars) (regexp-quote section)) end t)
                 (cl-incf matches))))
           (when (> matches 1) (error "multiple %s sections in heading; reconcile them first" section))
           (let ((bounds (org-dispatch--section-bounds section))
                 (created nil))
             (cond
              (bounds
               (save-excursion
                 (goto-char (car bounds))
                 (forward-line 1)
                 (let ((body-start (point))
                       (body-end (cdr bounds)))
                   (if append-mode
                       (progn
                         (goto-char body-end)
                         (skip-chars-backward " \t\n")
                         (unless (<= (point) body-start)
                           (end-of-line)
                           (insert "\n"))
                         (insert body "\n")
                         (when (looking-at-p "\\*") (insert "\n")))
                     (delete-region body-start body-end)
                     (unless (string-empty-p body)
                       (insert body "\n"))
                     (unless (eobp) (insert "\n"))))))
              (allow-create
               (setq created t)
               (save-excursion
                 (goto-char (save-excursion (org-end-of-subtree t t) (point)))
                 (skip-chars-backward " \t\n")
                 (end-of-line)
                 (insert "\n\n" stars " " section "\n")
                 (unless (string-empty-p body) (insert body "\n"))
                 (when (looking-at-p "\n?\\*")
                   (unless (looking-at-p "\n") (insert "\n")))))
              (t (error "no %s section in heading" section)))
             (goto-char start)
             (set-marker start nil)
             (let* ((after-sub (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)))
                    (new-rev (secure-hash 'sha256 (encode-coding-string after-sub 'utf-8)))
                    (file-sha (secure-hash 'sha256 (encode-coding-string (buffer-string) 'utf-8))))
               (setq result `((file . ,(file-relative-name file (org-dispatch--org-root)))
                              (heading . ,(or (when-let* ((id (org-entry-get nil "ID"))) (concat "id:" id))
                                              (org-get-heading t t t t)))
                              (section . ,section)
                              (revision . ,new-rev)
                              (fileSha256 . ,file-sha)
                              (created . ,(if created t :false))))))))) t)
    (princ (concat (org-dispatch--json result) "\n"))))

(defun org-edit-patch-file ()
  "Apply a file-level CAS patch or create a new .org file under org-root.
Args: FILE JSON ({baseSha256, oldText?, newText, all?, create?})."
  (pcase-let* ((`(,file ,json) (org-edit--args 2 "patch-file FILE JSON"))
               (spec (json-parse-string json :object-type 'plist :null-object nil :false-object :false))
               (base (plist-get spec :baseSha256))
               (old-text (plist-get spec :oldText))
               (new-text (plist-get spec :newText))
               (replace-all (eq (plist-get spec :all) t))
               (create (eq (plist-get spec :create) t))
               (target (org-edit--writable-org-path file create)))
    (unless (stringp new-text) (error "patch-file needs newText string"))
    (when (string-match-p "\r" new-text) (error "patch-file does not accept CR line endings"))
    (if (and create (equal base "none"))
        (progn
          (when (file-exists-p target)
            (error "file already exists: %s; read its sha256 to patch it" (file-relative-name target (org-dispatch--org-root))))
          (org-edit--check-worker-lines "" new-text)
          (make-directory (file-name-directory target) t)
          (let ((after (if (or (string-empty-p new-text) (string-suffix-p "\n" new-text)) new-text (concat new-text "\n"))))
            (org-dispatch--publish-text target after nil)
            (princ (concat (org-dispatch--json `((file . ,(file-relative-name target (org-dispatch--org-root)))
                                                 (sha256 . ,(org-author--sha after))
                                                 (created . t)))
                           "\n"))))
      (unless (and (stringp base) (string-match-p "\\`[0-9a-f]\\{64\\}\\'" base))
        (error "patch-file needs 64-hex baseSha256 from june org read (or \"none\" with create)"))
      (unless (file-regular-p target) (error "no file %s" file))
      (unless (and (stringp old-text) (not (string-empty-p old-text)))
        (error "patch-file needs non-empty oldText"))
      (let* ((before (org-dispatch--file-text target))
             (actual (org-author--sha before)))
        (unless (equal actual base)
          (error "file revision changed (expected %s, actual %s); re-read with june org read" base actual))
        (let ((count 0) (pos 0) after)
          (while (setq pos (string-search old-text before pos))
            (cl-incf count)
            (setq pos (+ pos (length old-text))))
          (when (= count 0) (error "oldText not found in %s" (file-relative-name target (org-dispatch--org-root))))
          (when (and (> count 1) (not replace-all))
            (error "oldText matched %d times in %s; include more context or pass all" count (file-relative-name target (org-dispatch--org-root))))
          (setq after (if replace-all
                          (string-replace old-text new-text before)
                        (let ((idx (string-search old-text before)))
                          (concat (substring before 0 idx) new-text (substring before (+ idx (length old-text)))))))
          (org-edit--check-worker-lines before after)
          (org-dispatch--publish-text target after before)
          (princ (concat (org-dispatch--json `((file . ,(file-relative-name target (org-dispatch--org-root)))
                                               (sha256 . ,(org-author--sha after))
                                               (created . :false)))
                         "\n")))))))

(defun org-edit-dispatch ()
  "Atomic locked Org operations on bot for remote dispatchers (kit/cog) and remote stop-task.
Args: SUBCMD JSON."
  (pcase-let* ((`(,subcmd ,json) (org-edit--args 2 "dispatch SUBCMD JSON"))
               (spec (json-parse-string json :object-type 'plist :array-type 'list :null-object nil :false-object :false))
               (create-lockfiles t) (file-precious-flag t))
    (pcase subcmd
      ("task-state"
       (let* ((id (plist-get spec :id))
              (todo (org-dispatch--todo-state (list :id id))))
         (princ (concat (org-dispatch--json `((id . ,id) (state . ,(or todo :null)))) "\n"))))
      ("task-read"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (id (plist-get spec :id))
              (heading (plist-get spec :heading))
              (out (org-dispatch--edit file id
                                       (lambda ()
                                         (let ((task (org-dispatch--task)))
                                           `((id . ,(or (plist-get task :id) :null))
                                             (state . ,(or (plist-get task :todo) :null))
                                             (heading . ,(plist-get task :heading))
                                             (host . ,(or (plist-get task :host) :null))
                                             (problem . ,(or (plist-get task :problem) :null))
                                             (revision . ,(org-dispatch--revision))
                                             (hash . ,(or (plist-get task :hash) :null)))))
                                       heading)))
         (princ (concat (org-dispatch--json out) "\n"))))
      ("claim"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (id (plist-get spec :id))
              (heading (plist-get spec :heading))
              (host (plist-get spec :host))
              (agent (plist-get spec :agent))
              (terminal (plist-get spec :terminal))
              (session (plist-get spec :session))
              (run-id (plist-get spec :runId))
              (revision (plist-get spec :revision))
              (fill (plist-get spec :fill))
              (set-props (plist-get spec :set))
              (repeat (eq (plist-get spec :repeat) t))
              (reclaim (eq (plist-get spec :reclaim) t))
              (result nil))
         (unless (and (stringp host) (member host org-dispatch-hosts))
           (error "unknown dispatcher host %s" host))
         (org-dispatch--edit
          file id
          (lambda ()
            (let* ((cur-state (org-dispatch-heading-state))
                   (cur-run (org-entry-get nil "JUNE_RUN_ID"))
                   (same-run (and run-id (equal cur-run run-id) (equal cur-state "WORK"))))
              (unless same-run
                (unless (equal cur-state "AUTO")
                  (error "expected AUTO, found %s; cannot claim" (or cur-state "no state")))
                (when (and revision (not reclaim)
                           (not (equal revision (org-dispatch--revision))))
                  (error "task revision changed before claim; re-read before launching"))
                (let ((task-host (plist-get (org-dispatch--task) :host)))
                  (when (and task-host (not (equal task-host host)))
                    (error "task belongs to %s, not %s" task-host host)))
                (when id (org-entry-put nil "ID" id))
                (unless (org-entry-get nil "ID") (org-id-get-create))
                (dolist (pair fill)
                  (let ((k (car pair)) (v (cadr pair)))
                    (unless (org-entry-get nil k) (org-entry-put nil k v))))
                (dolist (pair set-props)
                  (org-entry-put nil (car pair) (cadr pair)))
                (when run-id (org-entry-put nil "JUNE_RUN_ID" run-id))
                (when repeat
                  (org-entry-put nil "REPEAT_TO_STATE" "AUTO")
                  (org-dispatch--trim-log (org-entry-get nil "ID")))
                (org-todo "WORK")
                (org-toggle-tag "live" 'on))
              (when (and terminal session agent)
                (let ((link (format "herdr:%s/%s:%s" host agent session)))
                  (unless (string-search (concat link "@" terminal) (or (org-dispatch--sessions-text) ""))
                    (let ((org-dispatch-host host))
                      (org-dispatch--add-session (org-dispatch--session-link agent session terminal))))))
              (setq result `((id . ,(org-entry-get nil "ID"))
                             (state . ,(org-dispatch-heading-state))
                             (revision . ,(org-dispatch--revision))
                             (written . ,(if same-run :false t))))))
          heading)
         (princ (concat (org-dispatch--json result) "\n"))))
      ("session"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (id (plist-get spec :id))
              (heading (plist-get spec :heading))
              (raw-link (plist-get spec :link))
              (line (if (string-prefix-p "- " raw-link) raw-link (concat "- " raw-link))))
         (org-dispatch--edit
          file id
          (lambda ()
            (unless (string-search raw-link (or (org-dispatch--sessions-text) ""))
              (org-dispatch--add-session line)))
          heading)
         (princ (concat (org-dispatch--json `((ok . t))) "\n"))))
      ("park"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (id (plist-get spec :id))
              (heading (plist-get spec :heading))
              (reason (plist-get spec :reason))
              (who (or (plist-get spec :who) "Dispatcher")))
         (org-dispatch--edit
          file id
          (lambda ()
            (org-todo "LOOK")
            (org-dispatch--ask who reason))
          heading)
         (princ (concat (org-dispatch--json `((id . ,id) (state . "LOOK"))) "\n"))))
      ("uncertain"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (id (plist-get spec :id))
              (heading (plist-get spec :heading))
              (reason (plist-get spec :reason)))
         (org-dispatch--edit
          file id
          (lambda ()
            (unless (equal (org-dispatch-heading-state) "HOLD")
              (org-todo "HOLD")
              (org-entry-put nil "ASKED" (org-dispatch--stamp))
              (org-dispatch--say "Dispatcher"
                (concat "Review-loop launch ownership is uncertain; directory/slot remain reserved and no relaunch or terminal input is allowed. Jon must inspect hc, this receipt and child processes before recovery. " reason))))
          heading)
         (princ (concat (org-dispatch--json `((id . ,id) (state . "HOLD"))) "\n"))))
      ("handoff"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (id (plist-get spec :id))
              (heading (plist-get spec :heading))
              (cross (eq (plist-get spec :crossHost) t))
              (new-slug (plist-get spec :newSlug))
              (new-host (plist-get spec :newHost))
              (link (plist-get spec :link))
              (note (plist-get spec :note)))
         (org-dispatch--edit
          file id
          (lambda ()
            (org-entry-put nil "AGENT" new-slug)
            (when cross
              (org-entry-put nil "HOST" new-host)
              (org-entry-delete nil "ASKED")
              (org-todo "AUTO"))
            (when (and link (not (string-search link (or (org-dispatch--sessions-text) ""))))
              (org-dispatch--add-session (if (string-prefix-p "- " link) link (concat "- " link))))
            (org-dispatch--say "Dispatcher" note))
          heading)
         (princ (concat (org-dispatch--json `((id . ,id) (state . ,(if cross "AUTO" "WORK")))) "\n"))))
      ("note"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (id (plist-get spec :id))
              (heading (plist-get spec :heading))
              (who (or (plist-get spec :who) "Dispatcher"))
              (text (plist-get spec :text)))
         (org-dispatch--edit
          file id
          (lambda () (org-dispatch--say who text))
          heading)
         (princ (concat (org-dispatch--json `((ok . t))) "\n"))))
      ("finish"
       (let* ((id (plist-get spec :id))
              (todo (upcase (or (plist-get spec :todo) "")))
              (note (string-trim (or (plist-get spec :note) "")))
              (headline (when-let* ((h (plist-get spec :report))) (org-dispatch--validate-headline h)))
              (worker-name (or (plist-get spec :workerName) "Agent"))
              (file (or (org-dispatch--find id) (error "no heading with ID %s" id)))
              (file (org-edit--writable-org-path file))
              result final-state heading-title is-repeat)
         (unless (or (equal todo "ASK") (member todo (org-dispatch-task-states "reportable")))
           (error "STATE must be LOOK, ASK, HOLD, or DONE"))
         (when (and (equal todo "ASK") (string-empty-p note)) (error "ASK needs the question for Jon"))
         (when (and (equal todo "HOLD") (string-empty-p note)) (error "HOLD needs what the task waits for"))
         (setq result
               (org-dispatch--edit
                file id
                (lambda ()
                  (when (and (org-entry-get nil "JUNE_STOP_REQUEST")
                             (not (equal (org-entry-get nil "JUNE_STOP_REQUEST") (org-entry-get nil "JUNE_STOPPED"))))
                    (error "task has a pending stop request; cannot finish"))
                  (let ((task (org-dispatch--task))
                        (ask (equal todo "ASK")))
                    (setq heading-title (plist-get task :heading)
                          is-repeat (and (plist-get task :repeat) t))
                    (when (and (equal todo "DONE")
                               (or (plist-get task :review) (org-dispatch--in-loop-p)
                                   (org-entry-get nil "REVIEW_PARENT")))
                      (setq todo "LOOK"))
                    (when ask (setq todo "LOOK"))
                    (cond
                     (ask nil)
                     ((and (equal todo "DONE") is-repeat)
                      (org-dispatch--trim-words t)
                      (org-dispatch--log-run id "DONE" (plist-get task :todo) note))
                     ((not (string-empty-p note))
                      (org-dispatch--say worker-name note)))
                    (org-dispatch--todo todo headline)
                    (org-entry-delete nil "ASKED")
                    (org-entry-delete nil "JUNE_RUN_ID")
                    (when ask (org-dispatch--ask worker-name note))
                    (setq final-state (org-dispatch-heading-state))
                    (if ask "LOOK (asked)" final-state)))))
         (princ (concat (org-dispatch--json `((id . ,id) (result . ,result) (state . ,final-state)
                                              (heading . ,heading-title) (repeat . ,(if is-repeat t :false))))
                        "\n"))))
      ("retry"
       (let* ((id (plist-get spec :id))
              (when-text (string-trim (or (plist-get spec :when) "")))
              (note (string-trim (or (plist-get spec :note) "")))
              (file (or (org-dispatch--find id) (error "no heading with ID %s" id)))
              (file (org-edit--writable-org-path file))
              (time (if (string-empty-p when-text) (error "WHEN is missing, such as +1d 06:00") (org-read-date nil t when-text)))
              (org-time-was-given (string-match-p "[0-9]:[0-5][0-9]\\|\\b[0-9]\\{1,2\\}[ap]m\\b" when-text))
              (time (if org-time-was-given time (org-read-date nil t (format-time-string "%F" time))))
              (stamp (format-time-string (if org-time-was-given "%F %a %H:%M" "%F %a") time))
              (time (org-dispatch--stamp-time (concat "<" stamp ">")))
              left)
         (when (string-empty-p note) (error "retry needs a note saying what the task waits for"))
         (when (time-less-p time (time-add nil org-dispatch-retry-min))
           (error "<%s> is less than %d minutes away" stamp (/ org-dispatch-retry-min 60)))
         (org-dispatch--edit
          file id
          (lambda ()
            (let ((task (org-dispatch--task)))
              (unless (equal (plist-get task :todo) "WORK")
                (error "only a running task can retry; this one is %s" (plist-get task :todo)))
              (when (plist-get task :repeat)
                (error "a repeating task recurs on its own; finish it with DONE"))
              (when (< (plist-get task :retry) 1)
                (error "Jon allowed no more retries; finish with ASK or HOLD instead"))
              (setq left (1- (plist-get task :retry)))
              (org-entry-put nil "RETRY" (number-to-string left))
              (org-entry-put nil "SCHEDULED" (format "<%s>" stamp))
              (org-entry-delete nil "JUNE_RUN_ID")
              (org-dispatch--log-run id "AUTO" "WORK" (format "Retry <%s>: %s" stamp note))
              (org-todo "AUTO"))))
         (princ (concat (org-dispatch--json `((id . ,id) (left . ,left) (stamp . ,stamp))) "\n"))))
      ("stop-park"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (heading (plist-get spec :heading))
              (revision (plist-get spec :revision))
              (request (plist-get spec :request))
              (note (plist-get spec :note))
              (session (plist-get spec :session))
              (unowned (eq (plist-get spec :unowned) t))
              (result nil))
         (org-edit--at
          file heading
          (lambda ()
            (let* ((id (org-entry-get nil "ID"))
                   (replay (equal request (org-entry-get nil "JUNE_STOP_REQUEST")))
                   (confirmed (and replay (equal request (org-entry-get nil "JUNE_STOPPED")))))
              (unless (or confirmed replay)
                (unless (equal (org-dispatch-heading-state) "WORK")
                  (error "only a WORK dispatcher task can stop"))
                (unless (equal revision (org-dispatch--revision))
                  (error "task revision changed; read the task again"))
                (org-entry-put nil "JUNE_STOP_REQUEST" request)
                (if unowned
                    (progn
                      (org-entry-put nil "JUNE_STOPPED" request)
                      (org-todo "HOLD")
                      (org-dispatch--say "June"
                        (concat "Stop requested for a WORK task no dispatcher run owns; parked at HOLD without touching any terminal. An interactive session still on it has to stop by itself. " note)))
                  (when session
                    (org-entry-put nil "JUNE_STOP_SESSIONS"
                      (string-join (delete-dups (delq nil
                        (append (split-string (or (org-entry-get nil "JUNE_STOP_SESSIONS") ""))
                                (list (org-entry-get nil "JUNE_STOP_SESSION") session)))) " "))
                    (org-entry-put nil "JUNE_STOP_SESSION" session))
                  (org-todo "HOLD")
                  (org-dispatch--say "June"
                    (concat "Stop requested; parked at HOLD before checking the worker. " note))))
              (setq result `((id . ,id) (title . ,(org-get-heading t t t t))
                             (state . ,(org-dispatch-heading-state))
                             (replay . ,(if replay t :false))
                             (confirmed . ,(if confirmed t :false)))))) t)
         (princ (concat (org-dispatch--json result) "\n"))))
      ("stop-confirm"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (heading (plist-get spec :heading))
              (request (plist-get spec :request))
              (terminal (plist-get spec :terminal))
              (outcome (plist-get spec :outcome))
              (result nil))
         (org-edit--at
          file heading
          (lambda ()
            (unless (and (equal request (org-entry-get nil "JUNE_STOP_REQUEST"))
                         (equal (org-dispatch-heading-state) "HOLD"))
              (error "task changed during interruption; stop remains unconfirmed"))
            (unless (equal request (org-entry-get nil "JUNE_STOPPED"))
              (org-entry-put nil "JUNE_STOPPED" request)
              (org-dispatch--say "June"
                (format "Worker %s %s. Task remains HOLD; reassignment needs a separate authorized resume."
                        terminal
                        (pcase outcome
                          ("gone" "had already exited")
                          ("settled" "was not working and was left running")
                          ("interrupted" "stopped its turn at the interrupt")
                          ("background" "stopped its turn and its background tasks at the interrupt")
                          ("killed" "did not stop at the interrupt and was killed")
                          (_ outcome)))))
            (setq result `((id . ,(org-entry-get nil "ID")) (title . ,(org-get-heading t t t t))
                           (state . ,(org-dispatch-heading-state)) (stopped . t) (outcome . ,outcome)))) t)
         (princ (concat (org-dispatch--json result) "\n"))))
      ("review-park"
       (let* ((file (org-edit--writable-org-path (plist-get spec :file)))
              (id (plist-get spec :id))
              (reason (plist-get spec :reason)))
         (org-dispatch--edit
          file id
          (lambda ()
            (unless (org-entry-get nil "ASKED")
              (org-dispatch--ask "Dispatcher" (format "Agent review stopped: %s. Jon decides how to continue." reason)))))
         (princ (concat (org-dispatch--json `((id . ,id) (parked . t))) "\n"))))
      (_ (error "unknown dispatch subcommand: %s" subcmd)))))

(require 'org-author)

(provide 'org-edit)
;;; org-edit.el ends here

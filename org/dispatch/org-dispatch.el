;;; org-dispatch.el --- Run autonomous Org tasks with pi or Claude in herdr-core  -*- lexical-binding: t; -*-

;; Batch entry points:
;;   org-dispatch-run      watch running tasks, then launch eligible ones
;;   org-dispatch-scan     print the tasks this host would launch
;;   org-dispatch-reconcile --dry-run, show which workers an enabled run would retire
;;   org-dispatch-plan     SPEC.json, queue a requested plan without starting agents
;;   org-dispatch-finish   ID STATE [NOTE] [--report LINE], used by the agent to end its task
;;   org-dispatch-retry    ID WHEN NOTE, used by the agent to try again later
;;
;; A task is an AUTO heading in Jon's Org agenda files whose HOST is this host.
;; HOST and AGENT live in its property drawer; when either is missing, one tag
;; naming a known host or agent fills it, else June's configured default, and
;; the dispatcher writes it when it claims the task, as it does ID. Once set,
;; tags are decoration. SCHEDULED delays a task; a repeater makes it recur.
;; Other settings are properties: REVIEW, DEPLOY, LIVE_CONTENT, BRANCH, MODEL, DIR, and
;; RETRY, the number of times an agent may return the task to AUTO later.
;; REVIEW is yes (Jon reviews at LOOK, the default), no, or agent: the
;; dispatcher then starts an independent exact-commit review when the worker
;; finishes at LOOK, and advances it on the reviewer's verdict (see
;; "Standing agent review"). It may come from the project file's #+PROPERTY.
;; LOOK with an ASKED stamp is a question or a problem for Jon; HOLD means the
;; task waits on something outside, and nothing is for Jon to do, except an
;; uncertain review-loop launch, which stays HOLD with ASKED.
;; DEPENDS lists id:UUID prerequisites; every one must be DONE before launch.
;; While an agent works on it, a WORK task carries the :live: tag.

(require 'org)
(require 'org-id)
(require 'seq)
(require 'subr-x)
(require 'cl-lib)
(require 'parse-time)
(require 'ucs-normalize)

(defun org-dispatch--env (name default)
  (let ((value (getenv name)))
    (if (and value (not (string-empty-p value))) value default)))

(defconst org-dispatch-session-re "\\(?:[0-9a-f-]\\{36\\}\\|ses_[0-9A-Za-z]+\\)"
  "A session ID in a herdr link.
A UUID (Claude, Codex, pi, agy), or OpenCode's ses_ and letters and digits.")

(defconst org-dispatch--directory
  (file-name-directory (or load-file-name buffer-file-name default-directory)))

(defconst org-dispatch--shared
  (expand-file-name "../../shared" (file-name-directory (or load-file-name buffer-file-name)))
  "Shared data beside this revision's Org and desktop sources.")

(defun org-dispatch--json-file (file &optional object-type)
  "Read a complete JSON document from FILE."
  (with-temp-buffer
    (insert-file-contents file)
    (json-parse-string (buffer-string) :object-type (or object-type 'hash-table)
                       :array-type 'list :null-object nil :false-object nil)))

(defvar org-dispatch-config
  (expand-file-name "config.json"
                    (org-dispatch--env "JUNE_CONFIG_DIR"
                                       (expand-file-name "june" (org-dispatch--env "XDG_CONFIG_HOME" "~/.config"))))
  "June's config.json, whose topology and dispatch settings are read here.")

(defun org-dispatch--config ()
  (when (file-exists-p org-dispatch-config)
    ;; Keep arrays, null and false distinguishable from a missing setting.
    (with-temp-buffer
      (insert-file-contents org-dispatch-config)
      (json-parse-string (buffer-string)))))

(defun org-dispatch--config-object (key config)
  (let ((value (and (hash-table-p config) (gethash key config))))
    (when (hash-table-p value) value)))

(defvar org-dispatch-host
  (org-dispatch--env "ORG_DISPATCH_HOST" (car (split-string (system-name) "\\."))))
(defvar org-dispatch-harnesses-file
  (expand-file-name (org-dispatch--env "ORG_DISPATCH_HARNESSES"
                                       (expand-file-name "harnesses.json" org-dispatch--shared)))
  "Path to the shared harness JSON, defaulting to this revision's table.")

(defun org-dispatch--read-harnesses (file &optional legacy)
  "Read FILE as JSON, allowing an explicit LEGACY adapter regardless of its name."
  (let ((table
         (condition-case err
             (org-dispatch--json-file file 'alist)
           (json-parse-error
            (unless legacy (signal (car err) (cdr err)))
            (with-temp-buffer
              (insert "\n")
              (insert-file-contents file)
              (goto-char (point-min))
              (unless (search-forward "\nexport const HARNESSES = " nil t)
                (signal (car err) (cdr err)))
              (json-parse-buffer :object-type 'alist :array-type 'list :null-object nil :false-object nil))))))
    (mapcar (lambda (pair) (cons (symbol-name (car pair)) (cdr pair))) table)))

(defconst org-dispatch--harnesses
  (org-dispatch--read-harnesses org-dispatch-harnesses-file (org-dispatch--env "ORG_DISPATCH_HARNESSES" nil))
  "Shared harness table read from `org-dispatch-harnesses-file'.")

(defun org-dispatch--harness (name)
  "Table entry for harness NAME, or nil when unknown."
  (cdr (assoc name org-dispatch--harnesses)))

(defun org-dispatch--awaits-session-p (harness)
  "Non-nil when HARNESS picks its own session ID after launch."
  (let ((dispatch (alist-get 'dispatch (org-dispatch--harness harness))))
    (and (alist-get 'launchable dispatch)
         (not (alist-get 'sessionIdFlag dispatch)))))

(defun org-dispatch--config-topology (config)
  (let ((topology (and config (gethash "topology" config))))
    (when (and topology (not (hash-table-p topology)))
      (error "topology must be an object"))
    topology))

(defun org-dispatch--fleet (topology)
  "Return the configured host map, or nil when it is absent."
  (when-let* ((fleet (and topology (gethash "hosts" topology))))
    (let ((case-fold-search nil))
      (unless (and (hash-table-p fleet)
                   (cl-loop for name being the hash-keys of fleet using (hash-values entry)
                            always (and (string-match-p "\\`[a-z0-9][a-z0-9-]*\\'" name)
                                        (hash-table-p entry)
                                        (let ((ssh (gethash "ssh" entry)))
                                          (or (null ssh)
                                              (and (stringp ssh) (string-match-p "\\`[A-Za-z0-9_][A-Za-z0-9_.@:%+-]*\\'" ssh)))))))
        (error "topology.hosts must map plain host names to objects with optional SSH destinations")))
    fleet))

;; Keep interpreting persisted host tags and drawers across the fleet migration.
(defconst org-dispatch--legacy-hosts '("kit" "cog" "lux"))
(defvar org-dispatch-hosts nil "Known names for HOST drawers and tags.")
(defvar org-dispatch-default-host nil
  "Shared fallback for untagged work, or nil when a default must be configured.")
(defvar org-dispatch--defaults nil)

(defun org-dispatch--configure-host-routing (config)
  "Refresh known hosts, the shared fallback and dispatch defaults from CONFIG."
  (let* ((fleet (org-dispatch--fleet (org-dispatch--config-topology config)))
         (dispatch (org-dispatch--config-object "dispatch" config))
         (herdr (org-dispatch--config-object "herdr" config))
         (allowed (and dispatch (gethash "hosts" dispatch)))
         (default (and dispatch (gethash "host" dispatch)))
         (legacy-fleet (and (not fleet) herdr (gethash "hosts" herdr)))
         (configured (append (when fleet (sort (hash-table-keys fleet) #'string-lessp))
                             (when (vectorp allowed) (seq-filter #'stringp (append allowed nil)))
                             (when (stringp default) (list default))
                             (when (hash-table-p legacy-fleet) (sort (hash-table-keys legacy-fleet) #'string-lessp))))
         (override (org-dispatch--env "ORG_DISPATCH_HOSTS" nil))
         (known (if override (split-string override)
                  (delete-dups (append configured (list org-dispatch-host) org-dispatch--legacy-hosts nil))))
         ;; A list of new names can omit kit while it still runs the old dispatcher.
         (fallback (cond (override (car known))
                         ((or (null configured)
                              (seq-intersection configured org-dispatch--legacy-hosts))
                          (car org-dispatch--legacy-hosts)))))
    (setq org-dispatch-hosts known
          org-dispatch-default-host fallback
          org-dispatch--defaults (or dispatch (make-hash-table :test 'equal)))))

(defconst org-dispatch--startup-config (org-dispatch--config))
(org-dispatch--configure-host-routing org-dispatch--startup-config)
(defconst org-dispatch--missing-host
  "No shared default HOST. Set dispatch.host on all dispatchers or name a host on the task.")
(defconst org-dispatch-launchable
  (delq nil (mapcar (lambda (entry)
                      (when (alist-get 'launchable (alist-get 'dispatch (cdr entry)))
                        (car entry)))
                    org-dispatch--harnesses))
  "Agents this dispatcher can start; a task for another waits until it can.")
(defvar org-dispatch-agents
  (split-string (org-dispatch--env "ORG_DISPATCH_AGENTS" (string-join org-dispatch-launchable " ")))
  "Agents a task may name in AGENT or a tag.")
(defvar org-dispatch-root
  (expand-file-name (org-dispatch--env "ORG_DISPATCH_ROOT" "~/org"))
  "The Org root: projects live in its projects/, and it bounds the archive walk.
Scanned when Jon's Emacs config cannot list agenda files.")
(defvar org-dispatch-emacs-init
  (expand-file-name (org-dispatch--env "ORG_DISPATCH_EMACS_INIT" "~/.config/emacs/init.el"))
  "Jon's Emacs init file, loaded in batch to read `org-agenda-files'.")
(defvar org-dispatch-state-dir
  (expand-file-name "org-dispatch" (org-dispatch--env "XDG_STATE_HOME" "~/.local/state")))
(defvar org-dispatch-prompts
  ;; The Nix wrapper pins the prompts; from a checkout, use the ones beside this file.
  (expand-file-name (org-dispatch--env "ORG_DISPATCH_PROMPTS"
                                       (expand-file-name "../prompts" (file-name-directory (or load-file-name buffer-file-name))))))
(defvar org-dispatch-june (org-dispatch--env "ORG_DISPATCH_JUNE" "june")
  "The june command, which picks a roster agent for a task (june agents pick).
Without it a task naming one harness runs on it as before the roster.")
(defvar org-dispatch-model (getenv "ORG_DISPATCH_MODEL")
  "Model for harnesses marked defaultModelEnv (pi) when a task sets no MODEL.")

(defun org-dispatch--model-for (harness model)
  "Model flag value for roster HARNESS given MODEL.
Applies its prefix or `org-dispatch-model' when configured."
  (let* ((spec (org-dispatch--harness harness))
         (cli (alist-get 'cli spec))
         (dispatch (alist-get 'dispatch spec))
         (prefix (alist-get 'modelPrefix cli)))
    (cond ((and model prefix (not (string-search "/" model))) (concat prefix model))
          (model model)
          ((alist-get 'defaultModelEnv dispatch) org-dispatch-model))))
(defvar org-dispatch-max-agents
  (string-to-number (org-dispatch--env "ORG_DISPATCH_MAX_AGENTS" "5")))
(defvar org-dispatch-max-nudges
  (string-to-number (org-dispatch--env "ORG_DISPATCH_MAX_NUDGES" "3")))
(defvar org-dispatch-settle
  (let ((value (org-dispatch--env "ORG_DISPATCH_SETTLE" nil)))
    (and value (string-to-number value)))
  "Seconds a heading must stay unchanged before it launches.
Nil takes dispatch.settle from June's config.json, else 120.")
(defvar org-dispatch-nudge-after
  (string-to-number (org-dispatch--env "ORG_DISPATCH_NUDGE_AFTER" "300"))
  "Seconds an agent must stay idle in WORK before each nudge.")
(defvar org-dispatch-time-limit
  (string-to-number (org-dispatch--env "ORG_DISPATCH_TIME_LIMIT" "14400")))
(defvar org-dispatch-word-max 2000
  "The most characters of one entry of words in a LOGBOOK.")

(defvar org-dispatch-words-keep 12
  "Entries of words a LOGBOOK keeps before older ones go to archive.org.")

(defvar org-dispatch-words-budget 12000
  "Characters of words a LOGBOOK keeps before older ones go to archive.org.")

(defconst org-dispatch--word-re
  "^[ \t]*- \\([[:upper:]][[:alnum:]_-]*\\(?: [[:upper:]][[:alnum:]_-]*\\)?\\) \\(\\[[0-9]\\{4\\}-[0-9]\\{2\\}-[0-9]\\{2\\}[^]\n]*\\]\\): \\(.*\\)$"
  "An entry of words: WHO, its STAMP and the WORDS, matched case-sensitively.")

(defvar org-dispatch-log-keep
  (string-to-number (org-dispatch--env "ORG_DISPATCH_LOG_KEEP" "14"))
  "Run entries a repeating task keeps in its LOGBOOK; older ones go to archive.org.")
(defvar org-dispatch-retry-min
  (string-to-number (org-dispatch--env "ORG_DISPATCH_RETRY_MIN" "900"))
  "Seconds ahead a retry must be scheduled, so a task cannot spin.")

;; Org stamps are wall time, midnight without a time. libc silently uses UTC
;; if a named zone cannot be loaded, so refuse to use missing zone data.
(defvar org-dispatch-zone nil
  "The configured Org zone, or nil to inherit the host's time zone.")

(defun org-dispatch--configure-zone (config)
  "Set the effective Org zone from CONFIG, as a fresh batch Emacs would."
  (let* ((topology (org-dispatch--config-topology config))
         (zone (and topology (gethash "zone" topology))))
    (when zone
      (let ((zones (or (getenv "TZDIR") "/usr/share/zoneinfo")))
        (unless (and (stringp zone)
                     (string-match-p "\\`[A-Za-z0-9_+-]+\\(?:/[A-Za-z0-9_+-]+\\)*\\'" zone))
          (error "topology.zone must be an IANA time zone"))
        (unless (and (file-regular-p (expand-file-name zone zones))
                     (file-readable-p (expand-file-name zone zones)))
          (error "No zone data for %s in %s; set TZDIR" zone zones))))
    (unless (equal org-dispatch-zone zone)
      ;; set-time-zone-rule doesn't change process-environment. When the
      ;; configured zone is removed, restore the inherited TZ that batch sees.
      (set-time-zone-rule (or zone (getenv "TZ")))
      (setq org-dispatch-zone zone))))

(org-dispatch--configure-zone org-dispatch--startup-config)

(defun org-dispatch--wall-time (year month day hour minute)
  "Resolve a wall clock in the Org zone to epoch seconds.
Use the later instant for an overlap and advance by the size of a gap.
The UTC samples bracket the transition regardless of the local offset.
Decode each candidate explicitly so libc's previous time conversions do
not influence the result. See orgTime in src/tools/org.ts."
  (let* ((wall (time-convert (encode-time 0 minute hour day month year t) 'integer))
         (before (nth 8 (decode-time (- wall 86400))))
         (after (nth 8 (decode-time (+ wall 86400))))
         (low (min before after))
         (high (max before after))
         (later (- wall low))
         (earlier (- wall high)))
    (if (and (/= low high)
             (/= (nth 8 (decode-time later)) low)
             (= (nth 8 (decode-time earlier)) high))
        earlier
      later)))

(defun org-dispatch--stamp-time (stamp)
  "Resolve the start of an Org STAMP, including a range or repeater."
  (when stamp
    (pcase-let ((`(,_ ,minute ,hour ,day ,month ,year . ,_) (org-parse-time-string stamp)))
      (org-dispatch--wall-time year month day hour minute))))

(defconst org-dispatch--task-states
  (org-dispatch--json-file (expand-file-name "task-states.json" org-dispatch--shared)))
(defun org-dispatch-task-states (key)
  (gethash key org-dispatch--task-states))
(defconst org-dispatch--state-pattern
  (regexp-opt (append (org-dispatch-task-states "open") (org-dispatch-task-states "closed"))))
(defun org-dispatch-heading-state ()
  "The state of the heading at point, or nil."
  (org-get-todo-state))

(setq org-todo-keywords
      (let ((queued (org-dispatch-task-states "queued")))
        (list (append '(sequence) (remove queued (org-dispatch-task-states "open"))
                      '("|") (org-dispatch-task-states "closed"))
              (list 'sequence queued "|")))
      org-log-into-drawer t
      org-log-done 'time
      org-log-repeat nil
      org-auto-align-tags nil
      org-id-track-globally nil
      org-element-use-cache nil
      make-backup-files nil
      auto-save-default nil
      create-lockfiles nil)

(defvar org-state)
(defvar org-last-state)
;; :live: marks a WORK task an agent is at. Claiming adds it; June's daemon adds
;; it for an agent started by hand and takes it off when the session ends
;; (org-edit live). Which runs are the dispatcher's own is in its state files.
(defun org-dispatch--untag-live ()
  "Remove :live:, and the :auto: it replaced, from the heading at point."
  (dolist (tag '("live" "auto"))
    (when (member tag (org-get-tags nil t)) (org-toggle-tag tag 'off))))

(defun org-dispatch--leave-work ()
  "Out of WORK, a task is no agent's now: take off :live:,
and the state she had taken it from for an agent at work (org-edit-live)."
  (unless (equal org-state "WORK")
    (when (org-entry-get nil "LIVE_FROM") (org-entry-delete nil "LIVE_FROM"))
    (org-dispatch--untag-live)))
(add-hook 'org-after-todo-state-change-hook #'org-dispatch--leave-work)

;; ASKED marks a LOOK that holds a question or a problem for Jon. Leaving LOOK,
;; by a resume, a claim, or a close, answers it.
(defun org-dispatch--leave-asked ()
  (unless (equal org-state "LOOK") (org-entry-delete nil "ASKED")))
(add-hook 'org-after-todo-state-change-hook #'org-dispatch--leave-asked)

(defun org-dispatch--clear-scoped-deploy ()
  "Remove the queued deployment approval at point."
  (org-entry-delete nil "SCOPED_DEPLOY")
  (org-entry-delete nil "SCOPED_DEPLOY_SCOPE"))

(defun org-dispatch--consume-scoped-deploy ()
  ;; Only the next dispatch prompt carries the grant. A pause, retry, repeat,
  ;; or review handoff cannot inherit it.
  (unless (equal org-state "AUTO") (org-dispatch--clear-scoped-deploy)))
(add-hook 'org-after-todo-state-change-hook #'org-dispatch--consume-scoped-deploy)

;;; Repeaters

;; Org counts an active timestamp with a repeater anywhere in an entry as the
;; entry's repeater: in planning lines and body text, and also in property
;; values and drawer notes. Drawers are where June and her workers quote dates,
;; in a headline logged in LOGBOOK or a finish note an older version left in a
;; property, so a quoted <2026-12-08 09:00 +1y> made a one-off task repeat and
;; advanced the quote each time it closed. While Org looks for an entry's
;; repeater, here and in June's Emacs, a timestamp in a drawer is not one.
;; Planning lines and body text still are, as in Jon's Emacs.

(defvar org-dispatch--finding-repeater nil
  "Non-nil while Org looks for the repeater of the entry at point.")

(defun org-dispatch--find-repeater (find &rest args)
  "Run FIND, `org-get-repeat' or `org-auto-repeat-maybe', with ARGS, so that
timestamps in drawers are not the entry's repeater."
  (let ((org-dispatch--finding-repeater t))
    (apply find args)))

(defun org-dispatch--repeater-timestamp-p (at &optional extended)
  "Run AT, `org-at-timestamp-p', with EXTENDED, but answer nil for a timestamp
in a drawer while Org looks for a repeater."
  (let ((found (funcall at extended)))
    (if (and found org-dispatch--finding-repeater (eq extended 'agenda)
             (save-match-data
               (org-element-lineage (org-element-at-point) '(drawer property-drawer) t)))
        nil
      found)))

(advice-add 'org-get-repeat :around #'org-dispatch--find-repeater)
(advice-add 'org-auto-repeat-maybe :around #'org-dispatch--find-repeater)
(advice-add 'org-at-timestamp-p :around #'org-dispatch--repeater-timestamp-p)

(defvar org-dispatch--pending-headline nil
  "While `org-dispatch--todo' changes state, the note its LOGBOOK entry carries.")

;; A headline is the note of the state change it reports, logged in LOGBOOK as
;; Org logs a repeat (`org-dispatch--todo'). The newest entry, while its state
;; is still the heading's, is the task's report. A change without a headline
;; is logged only to end a report it would otherwise bring back, so a task
;; that never had one keeps the record Jon's Emacs gives it. A repeat's DONE is
;; its run, which `org-dispatch--log-run' or Org logs.
(defun org-dispatch--log-state ()
  ;; Reports and finish notes were once kept in the drawer.
  (dolist (property '("HEADLINE" "HEADLINE_STATE" "HEADLINE_AT" "DISPATCH_FINISH"))
    (org-entry-delete nil property))
  (when (and (member org-state (org-dispatch-task-states "reportable"))
             (not (and (member org-state org-done-keywords) (org-get-repeat)))
             (or org-dispatch--pending-headline
                 (let ((report (org-dispatch--report)))
                   (and (plist-get report :text) (equal (plist-get report :state) org-state)))))
    (save-excursion
      (org-back-to-heading t)
      (goto-char (org-log-beginning t))
      (insert (format "- State %-12s from %-12s %s%s\n"
                      (format "\"%s\"" (substring-no-properties org-state))
                      (if org-last-state (format "\"%s\"" (substring-no-properties org-last-state)) "")
                      (org-dispatch--stamp)
                      (if org-dispatch--pending-headline
                          (concat " \\\\\n  " org-dispatch--pending-headline)
                        ""))))))
(add-hook 'org-after-todo-state-change-hook #'org-dispatch--log-state)

(defun org-dispatch--ask (who text)
  "Put this LOOK entry to Jon: WHO's TEXT in its record and an ASKED stamp."
  (org-dispatch--say who text)
  (org-entry-put nil "ASKED" (org-dispatch--stamp)))

(defun org-dispatch--in-loop-p ()
  "Whether the entry at point is in an independent review loop: a development
task with live review state, or a review task."
  (and (or (org-entry-get nil "REVIEW_PHASE") (org-entry-get nil "DEV_REVIEW")
           (org-entry-get nil "REVIEW_PARENT"))
       t))

(defun org-dispatch--review-mode ()
  "Who reviews the entry at point: `jon', `agent', or `none'.
REVIEW may be inherited, so a project file's #+PROPERTY can set it."
  (pcase (downcase (or (org-entry-get nil "REVIEW" t) "yes"))
    ("no" 'none)
    ("agent" 'agent)
    (_ 'jon)))

(defun org-dispatch--log (format-string &rest args)
  (princ (concat (format-time-string "%F %T ") (apply #'format format-string args) "\n")))

;;; Herdr Core

;; hc runs each worker as the program of its own terminal. An address such as
;; t7 is never reused on its core, but an address alone is not proof of which
;; run owns a terminal: a reinstalled core starts again at t1. So the dispatcher
;; labels every worker with the task, the run, the agent and the session it
;; chose before launch, and checks all four before any input, interrupt or kill.
;; Status is whatever the agent reports through OSC 7501. A terminal without a
;; status is unknown, never idle.

(define-error 'org-dispatch-hc "hc failed")

(defun org-dispatch--hc-brief (args)
  "Short label for an hc invocation ARGS, omitting flags and multi-line prompts."
  (let ((cmd (car args))
        (arg (cadr args)))
    (if (and arg (not (string-prefix-p "-" arg)) (not (string-search "\n" arg)) (< (length arg) 40))
        (format "hc %s %s" cmd arg)
      (format "hc %s" cmd))))

(defun org-dispatch--hc (&rest args)
  "Run hc ARGS with JSON output and return the parsed result.
Failures signal `org-dispatch-hc' with hc's error kind, such as not_found."
  (let ((stderr (make-temp-file "org-dispatch")))
    (unwind-protect
        (with-temp-buffer
          (let ((exit (apply #'call-process "hc" nil (list t stderr) nil
                             (car args) "--json" (cdr args))))
            (unless (eq exit 0)
              (let* ((text (string-trim (concat (buffer-string)
                                                (with-temp-buffer
                                                  (insert-file-contents stderr)
                                                  (buffer-string)))))
                     (json (ignore-errors (json-parse-string text :object-type 'alist
                                                             :null-object nil :false-object nil)))
                     (err (alist-get 'error json)))
                (signal 'org-dispatch-hc
                        (list (or (alist-get 'kind err) "failed")
                              (format "%s: %s" (org-dispatch--hc-brief args)
                                      (or (alist-get 'message err) text))))))
            (goto-char (point-min))
            (unless (eobp)
              (json-parse-buffer :object-type 'alist :null-object nil :false-object nil))))
      (delete-file stderr))))

(defun org-dispatch--get (object &rest keys)
  (dolist (key keys object)
    (setq object (alist-get key object))))

(defun org-dispatch--hc-kind (err)
  "The hc error kind of a caught `org-dispatch-hc' ERR."
  (cadr err))

(defun org-dispatch--reason (err)
  "A readable message for a caught ERR, using hc's own words for hc failures."
  (if (eq (car err) 'org-dispatch-hc) (caddr err) (error-message-string err)))

(defun org-dispatch--terminal (address)
  "ADDRESS's terminal record, live or finished, or nil when hc has none."
  (condition-case err
      (org-dispatch--hc "get" address)
    (org-dispatch-hc
     (if (equal (org-dispatch--hc-kind err) "not_found") nil (signal (car err) (cdr err))))))

(defun org-dispatch--label (terminal key)
  (alist-get key (alist-get 'labels terminal) nil nil #'string=))

(defun org-dispatch--labels (terminal)
  "TERMINAL's labels as an alist with string keys."
  (mapcar (lambda (pair) (cons (symbol-name (car pair)) (cdr pair)))
          (alist-get 'labels terminal)))

(defun org-dispatch--owner (terminal)
  "The (TASK RUN AGENT SESSION) labels TERMINAL carries, or nil."
  (let ((labels (org-dispatch--labels terminal)))
    (mapcar (lambda (key) (cdr (assoc key labels)))
            '("org.task" "org.run" "org.agent" "org.session"))))

(defun org-dispatch--owns-p (state terminal)
  "Non-nil when TERMINAL is STATE's worker: every identity label matches."
  (and terminal
       (equal (org-dispatch--owner terminal)
              (list (plist-get state :id) (plist-get state :run)
                    (plist-get state :agent) (plist-get state :session)))))

(defun org-dispatch--live-p (terminal)
  (equal (alist-get 'state terminal) "live"))

(defun org-dispatch--status (terminal)
  "TERMINAL's reported status word; \"unknown\" when live without one; nil once gone.
TERMINAL is an hc get record, whose status is an object, or an hc ls row,
whose status is the bare word."
  (when (org-dispatch--live-p terminal)
    (let ((status (alist-get 'status terminal)))
      (or (if (stringp status) status (alist-get 'state status)) "unknown"))))

(defun org-dispatch--worker (state)
  "STATE's live worker terminal after checking its identity, else nil.
A terminal at STATE's address that carries other labels is not this run's."
  (let ((terminal (and (plist-get state :terminal)
                       (org-dispatch--terminal (plist-get state :terminal)))))
    (cond ((null terminal) nil)
          ((not (org-dispatch--owns-p state terminal))
           (org-dispatch--log "terminal %s no longer carries task %s's run; leaving it alone"
                              (plist-get state :terminal) (plist-get state :id))
           nil)
          ((org-dispatch--live-p terminal) terminal))))

(defun org-dispatch--worker-account (state)
  "The June account login (claude1, codex2, ...) STATE's worker runs on, or nil.
June's wrappers export JUNE_ACCOUNT, which the harness process keeps."
  (let ((pid (alist-get 'pid (org-dispatch--worker state))))
    (when (integerp pid) (org-dispatch--process-account pid 3))))

(defun org-dispatch--process-account (pid depth)
  "JUNE_ACCOUNT in process PID's environment, or in its descendants' to DEPTH.
A terminal started as a shell runs the harness as its child."
  (or (ignore-errors
        (with-temp-buffer
          (insert-file-contents-literally (format "/proc/%d/environ" pid))
          (when (re-search-forward "\\(?:^\\|\0\\)JUNE_ACCOUNT=\\([a-z]+[0-9]+\\)" nil t)
            (match-string 1))))
      (and (> depth 0)
           (seq-some (lambda (child) (org-dispatch--process-account (string-to-number child) (1- depth)))
                     (ignore-errors
                       (with-temp-buffer
                         (insert-file-contents-literally (format "/proc/%d/task/%d/children" pid pid))
                         (split-string (buffer-string))))))))

(defun org-dispatch--check-account (slot &optional model)
  "June's answer on whether login SLOT can still work for MODEL, an alist with
usable, reason and next, or nil when june cannot say."
  (let ((june (executable-find org-dispatch-june)))
    (when june
      (with-temp-buffer
        (apply #'call-process june nil '(t nil) nil
               "accounts" "check" slot "--refresh" "--json"
               (when (and (stringp model) (not (string-empty-p model)))
                 (list "--model" model)))
        (ignore-errors
          (json-parse-string (buffer-string) :object-type 'alist :null-object nil :false-object nil))))))

(defvar org-dispatch-max-switches 3
  "Account switches one run may make before its task goes to Jon.")

(defvar org-dispatch-max-handoffs 2
  "Agent-to-agent handoffs one run may make before its task goes to Jon.")

(defun org-dispatch--state-agent-name (state)
  "The roster slug when STATE ran a card, else its harness name."
  (let ((card (and (plist-get state :card)
                   (ignore-errors
                     (json-parse-string (plist-get state :card) :object-type 'alist :null-object nil :false-object nil)))))
    (or (alist-get 'slug card) (plist-get state :agent) "pi")))

(defun org-dispatch--state-worker-name (state)
  "Who STATE's worker signs its words as: its roster card's name, else Agent.
The name must read as an author (`org-dispatch--word-re', src/board.ts
parseDialog)."
  (let ((card (and (plist-get state :card)
                   (ignore-errors
                     (json-parse-string (plist-get state :card) :object-type 'alist :null-object nil :false-object nil)))))
    (let ((name (alist-get 'name card)))
      (if (and (stringp name) (let ((case-fold-search nil))
                                 (string-match-p "\\`[[:upper:]][[:alnum:]_-]*\\(?: [[:upper:]][[:alnum:]_-]*\\)?\\'" name))) name "Agent"))))

(defun org-dispatch--record-run (phase state &optional outcome note)
  "Best-effort record of a run start or end in June's database.
Calls `june agents record'; never fails a pass or blocks when june is absent."
  (let ((june (executable-find org-dispatch-june))
        (run (plist-get state :run))
        (id (plist-get state :id)))
    (when (and june run id)
      (let* ((agent (org-dispatch--state-agent-name state))
             (args (append (list "agents" "record" phase
                                 "--run" run
                                 "--task" id
                                 "--agent" agent
                                 "--title" (or (plist-get state :heading) "")
                                 "--harness" (or (plist-get state :agent) "")
                                 "--host" (or (plist-get state :host) org-dispatch-host)
                                 "--model" (or (plist-get state :model) ""))
                           (when (numberp (plist-get state :started))
                             (list "--started" (format "%.3f" (plist-get state :started))))
                           (when (equal phase "end")
                             (append (list "--outcome" (or outcome "stopped")
                                           "--switches" (number-to-string (or (plist-get state :switches) 0)))
                                     (when (and note (not (string-empty-p note)))
                                       (list "--note" note)))))))
        (ignore-errors
          (apply #'call-process june nil nil nil args))))))

(defun org-dispatch--log-event (kind state &rest args)
  "Best-effort append of KIND for STATE's task to this host's run log.
STATE needs :id and may carry :run, :started and :heading; ARGS are more
`june run-log append' flags. Never fails a pass or blocks when june is absent.
Run starts and ends reach the log through `june agents record'."
  (let ((june (executable-find org-dispatch-june))
        (id (plist-get state :id)))
    (when (and june id)
      (ignore-errors
        (apply #'call-process june nil nil nil "run-log" "append" kind
               "--task" id "--host" (or (plist-get state :host) org-dispatch-host)
               (append (when (plist-get state :run) (list "--run" (plist-get state :run)))
                       (when (numberp (plist-get state :started))
                         (list "--started" (format "%.3f" (plist-get state :started))))
                       (when (plist-get state :heading) (list "--title" (plist-get state :heading)))
                       args))))))

(defun org-dispatch--task-agents (state)
  "Candidate roster agents listed in :AGENTS: on STATE's Org heading, or nil."
  (ignore-errors
    (org-dispatch--edit (plist-get state :file) (plist-get state :id)
                        (lambda ()
                          (let ((agents (org-entry-get nil "AGENTS")))
                            (when agents (split-string agents))))
                        (plist-get state :heading))))

(defun org-dispatch--pick-handoff (names tried &optional file)
  "June's choice among handoff candidates NAMES across any host, skipping TRIED.
FILE is the task's Org file, so the card's instructions carry its
project's notes."
  (let ((june (executable-find org-dispatch-june)))
    (when june
      (with-temp-buffer
        (apply #'call-process june nil '(t nil) nil "agents" "pick" "--json"
               "--harnesses" (string-join org-dispatch-launchable ",")
               (append (when file (list "--file" file))
                       (when tried (list "--except" (string-join tried ",")))
                       names))
        (ignore-errors
          (json-parse-string (buffer-string) :object-type 'alist :null-object nil :false-object nil))))))

(defun org-dispatch--handoff (state reason)
  "Hand STATE's task off to the next available agent in :AGENTS: for REASON.
Same-host candidates start a fresh session immediately; cross-host candidates
re-queue the task AUTO for that host. Returns non-nil if handed off."
  (let* ((handoffs (or (plist-get state :handoffs) 0))
         (current (org-dispatch--state-agent-name state))
         (prev-tried (let ((raw (plist-get state :tried)))
                       (cond ((stringp raw) (split-string raw))
                             ((vectorp raw) (append raw nil))
                             ((listp raw) raw))))
         (tried (delete-dups (cons current prev-tried)))
         (candidates (unless (or (eq (plist-get state :review-loop) 1)
                                 (>= handoffs org-dispatch-max-handoffs))
                       (seq-remove (lambda (n) (member n tried))
                                   (org-dispatch--task-agents state))))
         (pick (and candidates (org-dispatch--pick-handoff candidates tried (plist-get state :file))))
         (card (alist-get 'card pick))
         (new-harness (or (alist-get 'harness card) (alist-get 'legacy pick)))
         (new-slug (or (alist-get 'slug card) (alist-get 'legacy pick)))
         (new-host (or (alist-get 'host card) org-dispatch-host)))
    (when (and new-slug (member new-harness org-dispatch-launchable))
      (let ((old-terminal (plist-get state :terminal))
            (id (plist-get state :id))
            (file (plist-get state :file))
            (heading (plist-get state :heading)))
        (when old-terminal (ignore-errors (org-dispatch--hc "kill" old-terminal)))
        (org-dispatch--record-run "end" state "handoff"
                                  (format "handed off to %s (%s): %s" new-slug new-host reason))
        (if (not (equal new-host org-dispatch-host))
            ;; Cross-host continuation is a fresh handoff from the Org record.
            (progn
              (org-dispatch--drop-state id)
              (let ((msg (format "%s could not continue (%s); handed off to %s on %s (re-queued AUTO for %s)."
                                 current reason new-slug new-host new-host)))
                (if (org-dispatch--remote-writer-p)
                    (org-dispatch--remote-call "handoff"
                      (list :file file :id id :heading heading :crossHost t :newSlug new-slug :newHost new-host :note msg))
                  (org-dispatch--edit file id
                    (lambda ()
                      (org-entry-put nil "AGENT" new-slug)
                      (org-entry-put nil "HOST" new-host)
                      (org-entry-delete nil "ASKED")
                      (org-todo "AUTO")
                      (org-dispatch--say "Dispatcher" msg))
                    heading)))
              (org-dispatch--log "%s: handed off from %s to %s on %s (%s)" id current new-slug new-host reason)
              t)
          ;; Same-host handoff: start a fresh session on the new agent immediately.
          (let* ((run (org-id-uuid))
                 (session (org-id-uuid))
                 (model-raw (alist-get 'model card))
                 (model (org-dispatch--model-for new-harness model-raw))
                 (command (or (org-dispatch--command new-harness) new-harness))
                 (task (list :id id :file file :heading heading :dir (plist-get state :dir)
                             :agent new-harness :model model :card card
                             :repeat (eq (plist-get state :repeat) 1)))
                 (note (format "You are taking over this Org task from %s, who could not continue (%s). This is a fresh handoff session. Read the whole Org heading, what its LOGBOOK says, and inspect the workspace (git status, git diff, recent files) before continuing the task."
                               current reason))
                 (space (org-dispatch--space (file-name-base file)))
                 (slug (alist-get 'slug card))
                 (new-state (append (list :id id :file file :heading heading :dir (plist-get state :dir)
                                          :agent new-harness :status "starting"
                                          :host org-dispatch-host :run run :session session
                                          :review-loop 0 :started (float-time) :nudges 0
                                          :switches 0 :handoffs (1+ handoffs) :tried (string-join tried " ")
                                          :repeat (or (plist-get state :repeat) 0))
                                    (when (plist-get state :share-dir) (list :share-dir t))
                                    (when model (list :model model))
                                    (when card (list :card (org-dispatch--json card))))))
            (condition-case err
                (let* (;; Read the task again for its brief: the launch spent any one-run deployment grant.
                       (current-task (org-dispatch--present-dir (org-dispatch--edit file id #'org-dispatch--task heading)))
                       (prompt (org-dispatch--opening current-task note))
                       (started (apply #'org-dispatch--hc "run" "--bg" "--no-parent"
                                       "--name" (org-dispatch--terminal-name (or slug new-harness) heading)
                                       "--cwd" (plist-get state :dir)
                                       "--label" (concat "org.dispatch=" org-dispatch-host)
                                       "--label" (concat "org.task=" id)
                                       "--label" (concat "org.run=" run)
                                       "--label" (concat "org.agent=" new-harness)
                                       "--label" (concat "org.session=" session)
                                       "--label" (concat "org.launch=" run)
                                       (append (when space (list "--label" (concat "herdr.space=" space)))
                                               (when slug (list "--label" (concat "june.agent=" slug)))
                                               (list "--")
                                               (org-dispatch--agent-argv task command nil session prompt))))
                       (address (alist-get 'address started)))
                  (unless address (error "hc run returned no terminal address"))
                  (setq new-state (plist-put new-state :terminal address))
                  (org-dispatch--save-state new-state)
                  (org-dispatch--await-start address new-harness)
                  (when (org-dispatch--awaits-session-p new-harness)
                    (setq new-state (org-dispatch--await-session new-state new-harness (plist-get state :dir) (plist-get new-state :started))))
                  (setq new-state (plist-put new-state :status "running"))
                  (org-dispatch--save-state new-state)
                  (let* ((session (org-dispatch--known-session new-state))
                         (link (and session (org-dispatch--session-link new-harness session address)))
                         (msg (format "%s could not continue (%s); handed off to %s in hc terminal %s."
                                      current reason new-slug address)))
                    (if (org-dispatch--remote-writer-p)
                        (org-dispatch--remote-call "handoff"
                          (append (list :file file :id id :heading heading :crossHost :false :newSlug new-slug :note msg)
                                  (when link (list :link link))))
                      (org-dispatch--edit file id
                        (lambda ()
                          (org-entry-put nil "AGENT" new-slug)
                          (when link (org-dispatch--add-session link))
                          (org-dispatch--say "Dispatcher" msg))
                        heading)))
                  (org-dispatch--record-run "start" new-state)
                  (org-dispatch--log "%s: handed off from %s to %s in %s (%s)" id current new-slug address reason)
                  t)
              (error
               (org-dispatch--park state (format "%s could not continue (%s), and handoff to %s failed: %s."
                                                 current reason new-slug (org-dispatch--reason err)))
               t))))))))

(defun org-dispatch--out-of-quota (state)
  "Continue STATE's idle worker on another account when its own has run out,
or hand off to another candidate in :AGENTS: if no account of its harness can.
Return non-nil when handled; nil leaves the worker to the usual nudges."
  (let* ((slot (org-dispatch--worker-account state))
         (card (and (plist-get state :card)
                    (ignore-errors
                      (json-parse-string (plist-get state :card) :object-type 'alist :null-object nil :false-object nil))))
         (model (or (plist-get state :model) (alist-get 'model card)))
         (check (and slot (org-dispatch--check-account slot model))))
    (when (and check (not (alist-get 'usable check)))
      (let ((next (alist-get 'next check))
            (reason (alist-get 'reason check))
            (switches (or (plist-get state :switches) 0))
            (shared (org-dispatch--shared-session-p (plist-get state :agent) (org-dispatch--known-session state))))
        (if (or (null next) (>= switches org-dispatch-max-switches) (not shared))
            (let ((why (format "%s ran out of quota (%s), and %s" slot reason
                               (cond ((null next) "no other account can continue it")
                                     ((not shared) "its session was not found where another account can resume it")
                                     (t (format "it already moved %d times" switches))))))
              (unless (org-dispatch--handoff state why)
                (org-dispatch--park state (concat why "."))))
          (org-dispatch--continue-elsewhere state slot reason))
        t))))

(defun org-dispatch--continue-elsewhere (state slot reason)
  "End STATE's worker on spent login SLOT and resume its session in a new
terminal through the harness's plain name, which picks an account with quota.
Sessions are shared between a harness's accounts, so the agent carries on."
  (let* ((agent (plist-get state :agent))
         (card (and (plist-get state :card)
                    (json-parse-string (plist-get state :card) :object-type 'alist :null-object nil :false-object nil)))
         (task (list :agent agent :heading (plist-get state :heading) :model (plist-get state :model) :card card))
         (command (or (org-dispatch--command agent) agent))
         (prompt (format "The account you were working on (%s) ran out of quota: %s. This is the same session, resumed on another account. Continue the task from where you stopped." slot reason))
         (old (plist-get state :terminal))
         ;; The old terminal's space, where Jon may have moved it, else the project's.
         (space (or (ignore-errors (org-dispatch--label (org-dispatch--terminal old) 'herdr.space))
                    (org-dispatch--space (file-name-base (plist-get state :file)))))
         (slug (alist-get 'slug card)))
    (ignore-errors (org-dispatch--hc "kill" old))
    (let* ((started (apply #'org-dispatch--hc "run" "--bg" "--no-parent"
                           "--name" (org-dispatch--terminal-name (or slug agent) (plist-get state :heading))
                           "--cwd" (plist-get state :dir)
                           "--label" (concat "org.dispatch=" org-dispatch-host)
                           "--label" (concat "org.task=" (plist-get state :id))
                           "--label" (concat "org.run=" (plist-get state :run))
                           "--label" (concat "org.agent=" agent)
                           "--label" (concat "org.session=" (plist-get state :session))
                           "--label" (concat "org.launch=" (plist-get state :run))
                           (append (when space (list "--label" (concat "herdr.space=" space)))
                                   (when slug (list "--label" (concat "june.agent=" slug)))
                                   (list "--")
                                   (org-dispatch--agent-argv task command (plist-get state :session) nil prompt))))
           (address (alist-get 'address started)))
      (unless address (error "hc run returned no terminal address"))
      (setq state (plist-put state :terminal address))
      (setq state (plist-put state :idle 0))
      (setq state (plist-put state :switches (1+ (or (plist-get state :switches) 0))))
      (org-dispatch--save-state state)
      (let ((msg (format "%s ran out of quota (%s); the session continues on another account in hc terminal %s." slot reason address)))
        (if (org-dispatch--remote-writer-p)
            (org-dispatch--remote-call "note"
              (list :file (plist-get state :file) :id (plist-get state :id) :heading (plist-get state :heading) :who "Dispatcher" :text msg))
          (org-dispatch--edit (plist-get state :file) (plist-get state :id)
            (lambda () (org-dispatch--say "Dispatcher" msg))
            (plist-get state :heading))))
      (org-dispatch--log "%s: %s ran out of quota; continued in %s" (plist-get state :id) slot address))))

(defun org-dispatch--agent-status (state)
  "STATE's worker status, or nil when its worker is gone."
  (org-dispatch--status (org-dispatch--worker state)))

(defun org-dispatch--session-terminals (session &optional host)
  "Terminals labelled with agent SESSION, on HOST when it is another machine."
  (let ((terminals (org-dispatch--get (org-dispatch--hc "ls" "--all" "--label" (concat "org.session=" session))
                                      'terminals)))
    (unless (vectorp terminals) (error "hc did not return a terminal list"))
    (seq-filter (lambda (terminal)
                  (let ((address (alist-get 'address terminal)))
                    (if (or (null host) (equal host org-dispatch-host))
                        (not (string-search "/" address))
                      (string-prefix-p (concat host "/") address))))
                terminals)))

(defun org-dispatch--busy-workers (id)
  "Live terminals labelled as task ID's worker whose agent is busy.
Busy is working or blocked. An idle or finished one, left from an earlier run,
may be adopted or retired; a busy one is still at the task, whatever the Org
file says."
  (let ((rows (org-dispatch--get (org-dispatch--hc "ls" "--label" (concat "org.task=" id)) 'terminals)))
    (unless (vectorp rows) (error "hc did not return a terminal list"))
    (delq nil (mapcar (lambda (row)
                        (and (member (org-dispatch--status row) '("working" "blocked"))
                             (alist-get 'address row)))
                      rows))))

(defun org-dispatch--runs-agent-p (row)
  "Non-nil when the terminal of ROW, from hc ls, has an agent in it now.
Labels do not say so: a shell its agent was quit from, or that hc opened where
it recovered a terminal, keeps them, and text sent there runs as a command. An
agent reports a status, or is a program hc names as a harness, or as june while
`june start' brings one up."
  (let ((program (alist-get 'agent row)))
    (and (org-dispatch--live-p row)
         (or (alist-get 'status row)
             (equal program "june")
             (seq-some (lambda (entry)
                         (or (equal program (car entry))
                             (seq-contains-p (alist-get 'aliases (cdr entry)) program)))
                       org-dispatch--harnesses))
         t)))

(defun org-dispatch--agent-in-p (terminal session)
  "Non-nil when TERMINAL, which carries SESSION's label, has an agent in it now."
  (seq-some (lambda (row) (and (equal (alist-get 'address row) (alist-get 'address terminal))
                               (org-dispatch--runs-agent-p row)))
            (org-dispatch--session-terminals session)))

(defun org-dispatch--became-shell-p (state)
  "Non-nil when STATE's worker terminal is a plain shell now, with no agent in it.
The terminal's own program must be the shell, as where hc recovered it: a custom
launcher whose agent reports no status is a worker still."
  (when-let* ((terminal (org-dispatch--worker state))
              (argv (append (alist-get 'argv terminal) nil)))
    (and (member (file-name-nondirectory (car argv)) '("bash" "fish" "nu" "sh" "zsh"))
         (seq-every-p (lambda (arg) (string-match-p "\\`-[il]+\\'" arg)) (cdr argv))
         (not (org-dispatch--agent-in-p terminal (plist-get state :session))))))

(defun org-dispatch--forget-session (session)
  "Take SESSION's label off live terminals no agent runs in any more.
The session is about to run in a new one, and two must never claim it."
  (dolist (row (append (org-dispatch--session-terminals session) nil))
    (when (and (org-dispatch--live-p row) (not (org-dispatch--runs-agent-p row)))
      (org-dispatch--hc "label" (alist-get 'address row) "org.session="))))

(defun org-dispatch--live-session (session agent)
  "The address of the live local terminal running AGENT's SESSION, if any.
Ambiguity is an error: two live terminals must never run one session."
  (let ((live (seq-filter (lambda (terminal)
                            (and (org-dispatch--runs-agent-p terminal)
                                 (equal (org-dispatch--label (org-dispatch--hc "get" (alist-get 'address terminal))
                                                             'org.agent)
                                        agent)))
                          (org-dispatch--session-terminals session))))
    (when (cdr live) (error "session %s runs in %d terminals" session (length live)))
    (alist-get 'address (car live))))

(defun org-dispatch--named-space (name)
  "The herdr-app space named NAME, from the labels of its live terminals.
The app labels each terminal it shows with where (\"SPACE / TAB\") and
herdr.space."
  (let ((pattern (concat "\\`\\(?:\\[[0-9]+\\] \\)?" (regexp-quote name) " / ")))
    (seq-some (lambda (row)
                (and (string-match-p pattern (or (alist-get 'where row) ""))
                     (org-dispatch--label (org-dispatch--terminal (alist-get 'address row)) 'herdr.space)))
              (ignore-errors (org-dispatch--get (org-dispatch--hc "ls") 'terminals)))))

(defun org-dispatch--space (project)
  "The herdr-app space for PROJECT's workers: the one named PROJECT, else main.
Spaces only decide where the app shows a worker; nil, with neither, keeps it
hidden. Without main, a worker opened from a link would join whatever space
the app was showing."
  (or (org-dispatch--named-space project) (org-dispatch--named-space "main")))

(defun org-dispatch--terminal-name (who heading)
  "A name for WHO's terminal on HEADING, such as fern-seedling-growth-chart.
hc allows 32 of a-z, 0-9, - and _, unique among its live terminals: the words
that fit, then -2 and on when an earlier run's terminal still has the name, or
the time when hc cannot list them."
  (let* ((words (split-string
                 (downcase (replace-regexp-in-string
                            "[\u0300-\u036f'’]" "" (ucs-normalize-NFD-string (format "%s" (or heading "")))))
                 "[^a-z0-9]+" t))
         (name (truncate-string-to-width (replace-regexp-in-string "[^a-z0-9]+" "-" (downcase who)) 16))
         (room t)
         (taken (condition-case nil
                    (mapcar (lambda (row) (alist-get 'name row))
                            (org-dispatch--get (org-dispatch--hc "ls") 'terminals))
                  (error 'unknown))))
    (dolist (word words)
      (cond ((not room))
            ((member word '("a" "an" "the" "and" "for" "in" "of" "on" "to" "with")))
            ((<= (+ (length name) 1 (length word)) 28) (setq name (concat name "-" word)))
            (t (setq room nil))))
    (if (eq taken 'unknown)
        (concat (string-trim-right (substring name 0 (min 25 (length name))) "-+") (format-time-string "-%H%M%S"))
      (let ((try name) (n 1))
        (while (member try taken) (setq n (1+ n) try (format "%s-%d" name n)))
        try))))

(defun org-dispatch--notify (title body &optional link)
  "Send a task-level notification through herdr-notify, when it is installed.
Terminal-level done and blocked notices come from its event consumer."
  (when (executable-find "herdr-notify")
    (ignore-errors
      (apply #'call-process "herdr-notify" nil 0 nil "send" "--title" title "--body" body
             (and link (list "--link" link))))))

;;; Org

(defvar org-dispatch--agenda-memo nil
  "Within one dispatcher run, its agenda files as (FILES . WRITE).
The run loads Jon's Emacs config once, not at every step that wants
the list. WRITE is non-nil while a list read from the config has yet
to be written to the cache file. Outside a run, which binds
`org-dispatch--memoize', every call reads the config again.")

(defvar org-dispatch--memoize nil
  "Non-nil while one dispatcher run may reuse its list of agenda files.")

(defun org-dispatch--agenda-files (&optional read-only)
  "Jon's `org-agenda-files', read by loading his Emacs config in batch.
Cache the list, and reuse the last good one when the config fails to load,
so a half-edited config does not stop dispatching.
READ-ONLY leaves the cache alone."
  (unless (and org-dispatch--memoize org-dispatch--agenda-memo)
    (setq org-dispatch--agenda-memo (org-dispatch--read-agenda-files)))
  (when (and (not read-only) (cdr org-dispatch--agenda-memo))
    (org-dispatch--write-agenda-cache (cadr org-dispatch--agenda-memo))
    (setcdr org-dispatch--agenda-memo nil))
  ;; A trash.org in an agenda folder holds discarded tasks, which nothing should list or run.
  (seq-filter (lambda (file)
                (and (file-regular-p file)
                     (not (org-dispatch-shelved-p file))))
              (car org-dispatch--agenda-memo)))

(defun org-dispatch--write-agenda-cache (files)
  "Write FILES to the cached agenda list, unless it already holds them.
June's boards read it, and a run whose config fails to load. The boards
watch the file and export the whole agenda when it changes, so an
unchanged list is left alone."
  (let ((cache (expand-file-name "agenda-files" org-dispatch-state-dir))
        (bytes (encode-coding-string (string-join files "\n") 'utf-8-unix)))
    ;; Compare bytes, not decoded text: a list in another encoding is rewritten as UTF-8, which the boards read.
    (unless (equal bytes (ignore-errors
                           (with-temp-buffer
                             (set-buffer-multibyte nil)
                             (insert-file-contents-literally cache)
                             (buffer-string))))
      (make-directory org-dispatch-state-dir t)
      (let ((coding-system-for-write 'no-conversion))
        (with-temp-file cache
          (set-buffer-multibyte nil)
          (insert bytes))))))

(defun org-dispatch--read-agenda-files ()
  "Jon's agenda files as (FILES . WRITE).
FILES come from his Emacs config, else the cache, else every Org file
under the root. WRITE holds the list read from the config, to be
written to the cache, or nil when the config failed to load."
  (let ((cache (expand-file-name "agenda-files" org-dispatch-state-dir))
        files)
    (when (file-readable-p org-dispatch-emacs-init)
      (with-temp-buffer
        (when (eq 0 (call-process
                     (expand-file-name invocation-name invocation-directory) nil '(t nil) nil
                     "--batch" "-l" org-dispatch-emacs-init "--eval"
                     "(dolist (f (org-agenda-files)) (princ (format \"\\norg-dispatch-file:%s\\n\" f)))"))
          (goto-char (point-min))
          (while (re-search-forward "^org-dispatch-file:\\(.+\\)$" nil t)
            (push (match-string 1) files)))))
    (if files
        (let ((files (nreverse files))) (cons files (list files)))
      (org-dispatch--log "could not read org-agenda-files from %s; using %s"
                         org-dispatch-emacs-init
                         (if (file-exists-p cache) "the cached list" org-dispatch-root))
      (list (if (file-exists-p cache)
                (with-temp-buffer
                  (insert-file-contents cache)
                  (split-string (buffer-string) "\n" t))
              (directory-files-recursively
               org-dispatch-root "\\.org\\'" nil
               (lambda (dir) (not (string-prefix-p "." (file-name-nondirectory dir))))))))))

(defun org-dispatch-shelved-p (file)
  "Non-nil when FILE holds no live tasks: an archive.org, a trash.org,
anything in an archive/ folder (such as the month files archive.org
rotates into), or a Syncthing conflict copy."
  (or (member (file-name-nondirectory file) '("archive.org" "trash.org"))
      (string-match-p "/archive/\\|\\.sync-conflict-" file)))

(defun org-dispatch--files (&optional agenda)
  "Live AGENDA files, or Jon's agenda files, with an AUTO heading."
  (seq-filter (lambda (file)
                (and (not (org-dispatch-shelved-p file))
                     (with-temp-buffer
                       (insert-file-contents file)
                       (re-search-forward "^\\*+ AUTO " nil t))))
              (or agenda (org-dispatch--agenda-files))))

(defun org-dispatch--remote-writer-p ()
  "Return the remote single-writer host when local Org writes are disallowed."
  (unless (or (equal (getenv "JUNE_LOCAL") "1")
              (equal (getenv "JUNE_ORG_SINGLE_WRITER") "off"))
    (let* ((raw (or (getenv "ORG_DISPATCH_WRITER_HOST") (getenv "JUNE_DAEMON_HOST")))
           (host (and raw (not (string-empty-p (string-trim raw)))
                      (car (last (split-string (string-trim raw) "@"))))))
      (when (and host (not (equal host org-dispatch-host)))
        host))))

(defun org-dispatch--remote-call (subcmd payload)
  "Send remote dispatcher Org operation SUBCMD with JSON PAYLOAD to bot.
Calls `june org dispatch' and fails closed; never falls back to local writes."
  (let* ((june (or (executable-find org-dispatch-june)
                   (error "cannot route %s to %s: %s not found" subcmd (org-dispatch--remote-writer-p) org-dispatch-june)))
         (json-arg (org-dispatch--json payload))
         (stderr-file (make-temp-file "org-dispatch-remote-err-")))
    (unwind-protect
        (with-temp-buffer
          (let ((status (call-process june nil (list t stderr-file) nil "org" "dispatch" subcmd json-arg)))
            (unless (eql status 0)
              (let ((err (with-temp-buffer
                           (insert-file-contents stderr-file)
                           (string-trim (buffer-string)))))
                (error "%s" (if (string-empty-p err)
                                (format "remote Org %s failed on %s (exit %s)" subcmd (org-dispatch--remote-writer-p) status)
                              err))))
            (let ((line (car (last (split-string (string-trim (buffer-string)) "\n" t)))))
              (when (and line (not (string-empty-p line)))
                (json-parse-string line :object-type 'plist :array-type 'list :null-object nil :false-object nil)))))
      (ignore-errors (delete-file stderr-file)))))

(defun org-dispatch--check-local-caller (state)
  "Validate local worker terminal ownership before routing finish/retry."
  (let ((status (plist-get state :status))
        (caller (getenv "HC_TERMINAL_ID")))
    (when (equal status "launch-uncertain")
      (error "launch ownership is uncertain; Jon must inspect the task, hc and child processes before recovery"))
    (when (equal status "stopping")
      (error "task stop is pending or completed; inspect before resuming, never finish or retry this run"))
    (when (and caller state (plist-get state :terminal)
               (member status '("starting" "running"))
               (not (equal caller (plist-get state :terminal))))
      (error "this worker is not the task's current dispatcher terminal"))))

(defun org-dispatch--edit (file id function &optional heading)
  "Call FUNCTION at the heading with ID in FILE, then save.
Without an ID in the file yet, find the HEADING by its text instead. Visit
the file fresh so concurrent edits by agents are not overwritten.
On non-writer hosts (`org-dispatch--remote-writer-p'), any buffer modification
is refused so automated code can never write to a local Syncthing Org replica."
  (let ((buffer (find-file-noselect file t)))
    (unwind-protect
        (with-current-buffer buffer
          (org-mode)
          ;; With a nil ID, org-find-property matches any heading that has one.
          (let ((position (or (and id (org-find-property "ID" id))
                              (and heading (org-find-exact-headline-in-buffer heading)))))
            (unless position (error "no heading %s in %s" (or heading id) file))
            (goto-char position)
            (prog1 (funcall function)
              (when (buffer-modified-p)
                (when-let* ((writer (org-dispatch--remote-writer-p)))
                  (set-buffer-modified-p nil)
                  (error "refusing local Org write to %s on %s; all automated Org writes must go through %s"
                         file org-dispatch-host writer))
                (save-buffer)))))
      (kill-buffer buffer))))

(defun org-dispatch--org-root ()
  "The Org root, as a directory name."
  (file-name-as-directory org-dispatch-root))

(defun org-dispatch--lookup-files (&optional agenda)
  "AGENDA and their archives, nearest directory first, up to the Org root."
  (let* ((agenda (or agenda (org-dispatch--agenda-files)))
         (root (org-dispatch--org-root))
         (seen (make-hash-table :test 'equal))
         archives)
    (dolist (file agenda)
      (let ((dir (file-name-directory file)))
        ;; A directory seen before had its parents walked then, so stop there:
        ;; `file-in-directory-p' resolves links and costs a second over Jon's files.
        (while (and dir (not (gethash dir seen)) (file-in-directory-p dir root))
          (puthash dir t seen)
          (let ((archive (expand-file-name "archive.org" dir))
                (tree (expand-file-name "archive" dir)))
            (when (file-readable-p archive) (push archive archives))
            (when (file-directory-p tree)
              (setq archives
                    (append (directory-files-recursively
                             tree "\\.org\\'" nil
                             (lambda (dir) (not (string-prefix-p "." (file-name-nondirectory dir)))))
                            archives))))
          (setq dir (unless (equal (directory-file-name dir) (directory-file-name root))
                      (file-name-directory (directory-file-name dir)))))))
    (seq-filter (lambda (file) (not (string-search ".sync-conflict-" file)))
                (delete-dups (append agenda (nreverse archives))))))

(defun org-dispatch--find (id &optional agenda)
  "Return the file holding ID in AGENDA or their archives."
  (seq-find (lambda (file)
              (with-temp-buffer
                (insert-file-contents file)
                (re-search-forward (format "^[ \t]*:ID:[ \t]+%s[ \t]*$" (regexp-quote id)) nil t)))
            (org-dispatch--lookup-files agenda)))

(defun org-dispatch--stamp ()
  (format-time-string (org-time-stamp-format t t)))

(defun org-dispatch--subtree-text ()
  (buffer-substring-no-properties
   (point) (save-excursion (org-end-of-subtree t t) (point))))

(defun org-dispatch--section-stars ()
  "Stars for a direct child of the entry at point."
  (make-string (1+ (org-current-level)) ?*))

(defun org-dispatch--section-bounds (title)
  "Return (BEGIN . END) of the child section TITLE of this entry."
  (save-excursion
    (let ((end (save-excursion (org-end-of-subtree t t) (point))))
      (when (re-search-forward (format "^%s %s[ \t]*$"
                                       (regexp-quote (org-dispatch--section-stars))
                                       (regexp-quote title))
                               end t)
        (let ((begin (match-beginning 0)))
          (goto-char begin)
          (cons begin (save-excursion (org-end-of-subtree t t) (point))))))))

(defun org-dispatch--append (title text)
  "Append TEXT to section TITLE of this entry, creating it when needed."
  (save-excursion
    (let ((section (org-dispatch--section-bounds title))
          (stars (org-dispatch--section-stars)))
      (if section
          (goto-char (cdr section))
        (goto-char (save-excursion (org-end-of-subtree t t) (point))))
      (skip-chars-backward " \t\n")
      (end-of-line)
      (insert (if section "\n" (format "\n\n%s %s\n" stars title)) text)
      (unless section
        (unless (looking-at-p "\n") (insert "\n"))
        (when (looking-at-p "\n\\*") (insert "\n"))))))

;; An entry's current agent sessions are herdr: links, a list item each, in its
;; own :SESSIONS: drawer after its other drawers, which only commands write: the
;; dispatcher for its runs, `org-edit session' for anyone else (Jon, 2026-12-14,
;; replacing the ** Sessions child section agents wrote by hand).

(defun org-dispatch--sessions-bounds ()
  "(BEGIN . END) of the entry at point's :SESSIONS: drawer, from the start
of its first line to the start of its :END: line, or nil."
  (save-excursion
    (org-back-to-heading t)
    (let ((limit (save-excursion (outline-next-heading) (point)))
          (case-fold-search t))
      (forward-line 1)
      (when (re-search-forward "^[ \t]*:SESSIONS:[ \t]*$" limit t)
        (let ((begin (line-beginning-position)))
          (when (re-search-forward "^[ \t]*:END:[ \t]*$" limit t)
            (cons begin (line-beginning-position))))))))

(defun org-dispatch--sessions-text ()
  "The entry at point's :SESSIONS: drawer as text, or nil."
  (when-let* ((drawer (org-dispatch--sessions-bounds)))
    (buffer-substring-no-properties (car drawer) (cdr drawer))))

(defun org-dispatch--add-session (line)
  "Add LINE, a herdr: link list item, to the entry at point's :SESSIONS:
drawer, creating the drawer after the entry's other drawers when needed."
  (save-excursion
    (let ((drawer (org-dispatch--sessions-bounds)))
      (if drawer
          (progn (goto-char (cdr drawer)) (insert line "\n"))
        (org-end-of-meta-data t)
        (skip-chars-backward " \t\n")
        (end-of-line)
        (insert "\n:SESSIONS:\n" line "\n:END:")
        (unless (or (eobp) (looking-at-p "\n")) (insert "\n"))))))

(defun org-dispatch--remove-sessions ()
  "Delete the entry at point's :SESSIONS: drawer, if it has one."
  (when-let* ((drawer (org-dispatch--sessions-bounds)))
    (save-excursion
      (goto-char (cdr drawer))
      (delete-region (car drawer) (min (point-max) (1+ (line-end-position)))))))

(defun org-dispatch--worker-note ()
  "The newest word of the entry at point not by the user, June or the
dispatcher: the last word of the worker, as its finish note."
  (when-let* ((said (seq-filter (lambda (w) (org-dispatch--worker-word-p (car w)))
                                (org-dispatch--words))))
    (nth 2 (car (last said)))))

(defun org-dispatch--trim-log (id)
  "Move LOGBOOK entries of the entry at point past `org-dispatch-log-keep'
to a run log heading for ID in archive.org beside this file, newest first."
  (save-excursion
    (let ((limit (save-excursion (outline-next-heading) (point)))
          items)
      (when (re-search-forward "^[ \t]*:LOGBOOK:[ \t]*\n" limit t)
        (let ((end (save-excursion (re-search-forward "^[ \t]*:END:" limit) (match-beginning 0))))
          ;; Words have their own limit (`org-dispatch--trim-words').
          (while (re-search-forward "^- " end t)
            (unless (let ((case-fold-search nil))
                      (save-excursion (goto-char (match-beginning 0)) (looking-at-p org-dispatch--word-re)))
              (push (match-beginning 0) items)))
          (setq items (nreverse items))
          (when (> (length items) org-dispatch-log-keep)
            (let ((cut (nth org-dispatch-log-keep items)))
              ;; Save the archive before deleting, so a failure loses nothing.
              (org-dispatch--archive-log id (buffer-substring-no-properties cut end))
              (delete-region cut end))))))))

(defun org-dispatch--archive-log (id text)
  "Put TEXT, LOGBOOK entries of the entry at point, at the top of ID's run log
in the archive.org beside this file."
  (let ((heading (org-get-heading t t t t))
        (olpath (save-excursion
                  (goto-char (org-entry-beginning-position))
                  (string-join (org-get-outline-path) "/")))
        (category (org-get-category))
        (source (abbreviate-file-name buffer-file-name)))
    (org-dispatch--edit-archive
     (expand-file-name "archive.org" (file-name-directory buffer-file-name))
     id text
     (format ":ARCHIVE_FILE: %s\n:ARCHIVE_OLPATH: %s\n:ARCHIVE_CATEGORY: %s\n"
             source olpath category)
     heading)))

(defun org-dispatch--log-run (id to from note)
  "Log this run in the LOGBOOK of the entry at point as a change FROM to TO
with NOTE, moving the :SESSIONS: links into it, then trim the log."
  (let ((links (let ((text (or (org-dispatch--sessions-text) "")) (start 0) found)
                 (while (string-match "\\[\\[herdr:[^]]+\\]\\[[^]]+\\]\\]" text start)
                   (push (match-string 0 text) found)
                   (setq start (match-end 0)))
                 (nreverse found))))
    (org-dispatch--remove-sessions)
    (save-excursion
      (goto-char (org-log-beginning t))
      (insert (format "- State %-12s from %-12s %s \\\\\n  %s\n"
                      (format "\"%s\"" to) (format "\"%s\"" from)
                      (org-dispatch--stamp)
                      (string-trim (concat (string-join links " ") " " note)))))
    (org-dispatch--trim-log id)))

(defun org-dispatch--edit-archive (file id text properties heading)
  "Insert TEXT at the top of ID's run log in FILE, creating it when needed."
  (let ((buffer (find-file-noselect file t)))
    (unwind-protect
        (with-current-buffer buffer
          (org-mode)
          (let ((position (org-find-property "ARCHIVE_ID" id)))
            (if position
                (goto-char position)
              (goto-char (point-max))
              (unless (bolp) (insert "\n"))
              (insert (format "\n* %s run log\n:PROPERTIES:\n:ARCHIVE_ID: %s\n%s:END:\n"
                              heading id properties))
              (forward-line -1))
            ;; Its last write: `org-edit rotate' moves it to that month's file once the month ends.
            (org-entry-put nil "ARCHIVE_TIME" (format-time-string "%Y-%m-%d %a %H:%M")))
          (org-end-of-meta-data)
          (insert text)
          (save-buffer))
      (kill-buffer buffer))))

;;; The record

;; What is said about a task, by its worker, the user, June and the
;; dispatcher, is kept in its LOGBOOK beside Org's state changes, newest
;; first, an entry a line: "- WHO [STAMP]: WORDS" (Jon, 2026-12-14: the
;; conversation itself is the agent's session, on the task sheet's floor; this
;; is the record that outlives a session, a sleeping host or a change of
;; agent).  Three rules keep the drawer readable: line breaks are flattened,
;; an entry is at most `org-dispatch-word-max' characters, and past
;; `org-dispatch-words-keep' entries or `org-dispatch-words-budget'
;; characters the older ones go to archive.org, apart from the runs
;; `org-dispatch-log-keep' counts.  The Dialog sections tasks had before
;; were moved here on 2026-12-14, each whole in its task's run log too.

(defun org-dispatch--one-line (text &optional whole)
  "TEXT as one line of a LOGBOOK, cut at `org-dispatch-word-max' unless WHOLE."
  (let ((line (string-trim (replace-regexp-in-string "[ \t]*\n[ \t\n]*" " " (or text "")))))
    (if (and (not whole) (> (length line) org-dispatch-word-max))
        (concat (substring line 0 (1- org-dispatch-word-max)) "…")
      line)))

(defun org-dispatch--log-words ()
  "The entries of words in the LOGBOOK of the entry at point, newest first, as
plists of :who :at :words and their :begin and :end."
  (save-excursion
    (org-back-to-heading t)
    (let ((limit (save-excursion (outline-next-heading) (point)))
          (case-fold-search nil) words)
      (when (re-search-forward "^[ \t]*:LOGBOOK:[ \t]*$" limit t)
        (let ((end (save-excursion (and (re-search-forward "^[ \t]*:END:" limit t) (match-beginning 0)))))
          (forward-line 1)
          (while (and end (< (point) end))
            (if (not (looking-at org-dispatch--word-re))
                (forward-line 1)
              (let ((begin (point))
                    (word (list :who (match-string-no-properties 1) :at (match-string-no-properties 2)
                                :words (match-string-no-properties 3))))
                (forward-line 1)
                (while (and (< (point) end) (not (looking-at-p "^[ \t]*- ")))
                  (forward-line 1))
                (push (append word (list :begin begin :end (point))) words))))))
      (nreverse words))))

(defun org-dispatch--words ()
  "What was said about the entry at point, oldest first, as (WHO STAMP WORDS)."
  (mapcar (lambda (w) (list (plist-get w :who) (plist-get w :at) (plist-get w :words)))
          (reverse (org-dispatch--log-words))))

(defun org-dispatch--user-name ()
  "How the user signs, from June's config (user.name), else Jon."
  (let ((name (ignore-errors (gethash "name" (org-dispatch--config-object "user" (org-dispatch--config))))))
    (if (and (stringp name) (not (string-empty-p name))) name "Jon")))

(defun org-dispatch--worker-word-p (who)
  "Whether WHO signs as a task's worker: not the user, June or the dispatcher."
  (not (member who (list "Jon" "June" "Dispatcher" (org-dispatch--user-name)))))

(defun org-dispatch--say (who text &optional whole)
  "Record WHO's TEXT about the entry at point in its LOGBOOK, as one line,
kept WHOLE when it holds what an edit replaced."
  (let ((line (org-dispatch--one-line text whole)))
    (unless (string-empty-p line)
      (save-excursion
        (org-back-to-heading t)
        (goto-char (org-log-beginning t))
        (insert (format "- %s %s: %s\n" who (org-dispatch--stamp) line)))
      (org-dispatch--trim-words))))

(defun org-dispatch--trim-words (&optional all)
  "Move the LOGBOOK's words past `org-dispatch-words-keep' entries, or
`org-dispatch-words-budget' characters, to archive.org beside this file, as
`org-dispatch--trim-log' moves old runs.  The newest two always stay, unless
ALL moves every one, as a repeat's run ends.  A heading without an ID keeps
them all, having no run log to go to."
  (when-let* ((id (org-entry-get nil "ID")))
    (let ((kept 0) (size 0) (full nil) old)
      (dolist (w (org-dispatch--log-words))
        (let ((n (- (plist-get w :end) (plist-get w :begin))))
          (if (and (not full) (not all) (or (< kept 2) (and (< kept org-dispatch-words-keep)
                                                  (<= (+ size n) org-dispatch-words-budget))))
              (setq kept (1+ kept) size (+ size n))
            (setq full t)
            (push w old))))
      ;; OLD is oldest first: the run log takes them newest first, and they
      ;; go from the bottom up, so each place stays true.
      (when old
        (org-dispatch--archive-log
         id (mapconcat (lambda (w) (buffer-substring-no-properties (plist-get w :begin) (plist-get w :end)))
                       (reverse old) ""))
        (dolist (w old) (delete-region (plist-get w :begin) (plist-get w :end)))))))

(defun org-dispatch--project-repos (file)
  "Local repository links in FILE's preamble, in either the one-line
=Repository:= form or the =Repositories:= list."
  (with-temp-buffer
    (insert-file-contents file)
    (let (repos (end (or (re-search-forward "^\\* " nil t) (point-max))))
      (goto-char (point-min))
      (while (re-search-forward "\\[\\[file:\\([^]]+\\)\\]\\[local\\]\\]" end t)
        (push (directory-file-name (expand-file-name (match-string 1))) repos))
      (nreverse repos))))

(defun org-dispatch--project-dir (file)
  "The project's only local repository, or the project directory."
  (let ((repos (org-dispatch--project-repos file)))
    (if (= (length repos) 1)
        (car repos)
      (directory-file-name (file-name-directory file)))))

(defun org-dispatch--default (key fallback)
  "June's dispatch KEY, such as \"host\" or \"settle\", or FALLBACK when it
has none of FALLBACK's type. A nil FALLBACK returns the untyped value."
  (unless org-dispatch--defaults
    (setq org-dispatch--defaults
          (or (ignore-errors (org-dispatch--config-object "dispatch" (org-dispatch--config)))
              (make-hash-table :test 'equal))))
  (let ((value (gethash key org-dispatch--defaults)))
    (cond ((and (stringp fallback) (stringp value) (not (string-empty-p value))) value)
          ((and (numberp fallback) (natnump value)) value)
          ((null fallback) value)
          (t fallback))))

(defun org-dispatch--default-host ()
  "Return the configured fallback for untagged work, or nil."
  (let ((host (org-dispatch--default "host" (or org-dispatch-default-host ""))))
    (unless (string-empty-p host) host)))

(defun org-dispatch--command (agent)
  "Executable override for AGENT, or nil for Herdr's native launcher."
  (let ((commands (org-dispatch--default "commands" nil)))
    (when commands
      (unless (hash-table-p commands) (error "dispatch.commands must be an object"))
      (maphash
       (lambda (kind command)
         (unless (and (member kind org-dispatch-launchable) (stringp command)
                      (string-match-p "\\`\\(?:[A-Za-z0-9_][A-Za-z0-9_.+-]*\\|/[A-Za-z0-9_./+-]+\\)\\'" command))
           (error "dispatch.commands must map %s to executable names or absolute paths, without arguments"
                  (string-join org-dispatch-launchable ", "))))
       commands)
      (gethash agent commands))))

(defun org-dispatch--resolve (property known default)
  "The entry's PROPERTY: from its drawer, else the one tag among KNOWN on the
heading, else in #+FILETAGS, else DEFAULT. Return (:value V :fill BOOL) or
(:problem TEXT); :fill means the drawer lacks it."
  (let ((set (org-entry-get nil property)))
    (if set
        (if (member set known)
            (list :value set)
          (list :problem (format "%s %s is not one of %s" property set (string-join known ", "))))
      (let ((tagged (or (seq-intersection (org-get-tags nil t) known)
                        (seq-intersection org-file-tags known))))
        (cond ((cdr tagged)
               (list :problem (format "tagged for %s" (string-join tagged " and "))))
              (tagged (list :value (car tagged) :fill t))
              ((member default known) (list :value default :fill t))
              ((and (equal property "HOST") (null default)) (list :problem org-dispatch--missing-host))
              (t (list :problem (format "no %s, and the default %s is not one of %s"
                                        property default (string-join known ", ")))))))))

(defun org-dispatch--validate-scoped-approval (grant kind)
  "Validate bounded KIND of approval GRANT alist and return it."
  (unless (and (listp grant) (= (length grant) 3) (seq-every-p #'consp grant)
               (seq-every-p (lambda (key)
                              (let ((value (alist-get key grant)))
                                (and (stringp value) (<= (length value) 4000)
                                     (not (string-empty-p (string-trim value)))
                                     (not (string-match-p "[[:cntrl:]]" value)))))
                            '(target actions limits)))
    (error "%s needs only target, actions and limits, each one non-empty line of at most 4000 characters" kind))
  grant)

(defun org-dispatch--parse-scoped-approval (text kind)
  "Read a bounded KIND of approval from JSON TEXT."
  (org-dispatch--validate-scoped-approval
   (condition-case nil (json-parse-string text :object-type 'alist)
     (error (error "invalid %s JSON" kind)))
   kind))

(defun org-dispatch--approval-scope (kind &rest bindings)
  "Bind KIND of approval to this task, its unique Scope and any extra BINDINGS."
  (let ((level (1+ (org-outline-level)))
        (end (save-excursion (org-end-of-subtree t t)))
        (count 0) scope)
    (save-excursion
      (forward-line 1)
      (while (re-search-forward (format "^%s Scope[ \t]*$" (regexp-quote (make-string level ?*))) end t)
        (setq count (1+ count))
        (setq scope (string-trim (buffer-substring-no-properties
                                 (line-beginning-position 2) (save-excursion (org-end-of-subtree t t)))))))
    (unless (and (= count 1) (not (string-empty-p scope)))
      (error "%s approval needs one non-empty Scope section" kind))
    (secure-hash 'sha256 (json-serialize (vconcat (vector (org-entry-get nil "ID")
                                                        (org-get-heading t t t t)
                                                        (org-entry-get nil "DIR") scope)
                                                bindings)))))

(defun org-dispatch--deployment-scope (grant)
  "Bind GRANT to the queued request, assignment and approved scope."
  (let ((file (file-truename buffer-file-name)))
    (org-dispatch--approval-scope
     "scoped deployment" file
     (or (org-entry-get nil "DIR") (org-dispatch--project-dir file))
     (org-entry-get nil "HOST") (org-entry-get nil "BRANCH")
     (org-entry-get nil "JUNE_REQUEST")
     (vector (alist-get 'target grant) (alist-get 'actions grant) (alist-get 'limits grant)))))

(defun org-dispatch--scoped-deploy (live-content)
  "Return the queued deployment approval, or signal an invalid grant."
  (let ((text (org-entry-get nil "SCOPED_DEPLOY"))
        (scope (org-entry-get nil "SCOPED_DEPLOY_SCOPE")))
    (when (or text scope)
      (unless (and text scope)
        (error "incomplete scoped deployment approval; resume with explicit approval again"))
      (when (or live-content (org-dispatch--in-loop-p))
        (error "scoped deployment approval cannot be combined with live-content approval or a review handoff"))
      (let ((grant (org-dispatch--parse-scoped-approval text "scoped deployment")))
        (unless (equal scope (org-dispatch--deployment-scope grant))
          (error "scoped deployment approval changed; resume with explicit approval again"))
        grant))))

(defun org-dispatch--live-content ()
  "Return valid saved approval, or refuse malformed or changed scope."
  (let ((text (org-entry-get nil "LIVE_CONTENT"))
        (scope (org-entry-get nil "LIVE_CONTENT_SCOPE")))
    (when (or text scope)
      (unless (and text scope) (error "incomplete live-content approval; reconfirm or revoke it"))
      (let ((grant (org-dispatch--parse-scoped-approval text "live-content")))
        (unless (equal scope (org-dispatch--approval-scope "live-content"))
          (error "live-content approval scope changed; reconfirm or revoke it"))
        grant))))

(defun org-dispatch--task ()
  "Describe the entry at point."
  (let* ((host (org-dispatch--resolve "HOST" org-dispatch-hosts
                                      (org-dispatch--implied-host)))
         (named (org-dispatch--roster-names))
         ;; A roster task's harness is known once June picks its agent.
         (agent (if named (list :value nil)
                  (org-dispatch--resolve "AGENT" org-dispatch-agents
                                         (org-dispatch--default "agent" "pi"))))
         (section (org-dispatch--sessions-bounds))
         (dir (org-entry-get nil "DIR"))
         (live-content (condition-case err (org-dispatch--live-content)
                         (error (list (cons 'error (error-message-string err))))))
         (scoped-deploy (condition-case err (org-dispatch--scoped-deploy live-content)
                          (error (list (cons 'error (error-message-string err))))))
         sessions)
    ;; Only the :SESSIONS: drawer names this run's sessions; LOGBOOK holds past runs.
    (when section
      (save-excursion
        (goto-char (car section))
        (while (re-search-forward
                (format "herdr:%s/\\(%s\\):\\(%s\\)"
                        (regexp-quote org-dispatch-host)
                        (mapconcat #'regexp-quote org-dispatch-launchable "\\|")
                        org-dispatch-session-re)
                (cdr section) t)
          (push (cons (match-string 1) (match-string 2)) sessions))))
    (list :file buffer-file-name
          :id (org-entry-get nil "ID")
          :heading (org-get-heading t t t t)
          :todo (org-dispatch-heading-state)
          :host (plist-get host :value)
          :agent (plist-get agent :value)
          :problem (or (plist-get host :problem) (plist-get agent :problem)
                       (alist-get 'error live-content) (alist-get 'error scoped-deploy))
          :fill (append (when (plist-get agent :fill) (list (cons "AGENT" (plist-get agent :value))))
                        (when (plist-get host :fill) (list (cons "HOST" (plist-get host :value)))))
          :scheduled (org-dispatch--stamp-time (org-entry-get nil "SCHEDULED"))
          :repeat (org-get-repeat)
          :depends (split-string (or (org-entry-get nil "DEPENDS") ""))
          :retry (string-to-number (or (org-entry-get nil "RETRY") "0"))
          :june (or (org-entry-get nil "JUNE_REQUEST") (org-entry-get nil "PLAN_REQUEST"))
          :review-loop (org-dispatch--in-loop-p)
          :review (not (eq (org-dispatch--review-mode) 'none))
          :agent-review (eq (org-dispatch--review-mode) 'agent)
          :deploy (equal (downcase (or (org-entry-get nil "DEPLOY") "no")) "yes")
          ;; A task that never edits its directory, such as a read-only review
          ;; or one working in its own worktree, neither waits for it nor holds
          ;; it. Agent review commits in the worktree, so it always holds it.
          :share-dir (and (equal (downcase (or (org-entry-get nil "SHARE_DIR") "no")) "yes")
                          (not (eq (org-dispatch--review-mode) 'agent))
                          (not (org-dispatch--in-loop-p)))
          :live-content live-content
          :scoped-deploy scoped-deploy
          :branch (org-entry-get nil "BRANCH")
          :model (or (org-entry-get nil "MODEL")
                     (when (alist-get 'defaultModelEnv (alist-get 'dispatch (org-dispatch--harness (plist-get agent :value))))
                       org-dispatch-model))
          :model-set (org-entry-get nil "MODEL")
          ;; Roster agents to choose among, in Jon's order: AGENTS, a roster
          ;; AGENT, or June's dispatch.roster. A harness name among them is an
          ;; unnamed worker on it; a task naming only its harness has none.
          :roster named
          :agents (split-string (or (org-entry-get nil "AGENTS") ""))
          :sessions sessions
          :stopped (cons (org-entry-get nil "JUNE_STOP_SESSION")
                         (split-string (or (org-entry-get nil "JUNE_STOP_SESSIONS") "")))
          :dir (if dir (expand-file-name dir) (org-dispatch--project-dir buffer-file-name))
          :repos (org-dispatch--project-repos buffer-file-name)
          ;; An interrupted session stays in history but must never receive work again.
          :session (org-dispatch--session-for
                    sessions (plist-get agent :value)
                    (cons (org-entry-get nil "JUNE_STOP_SESSION")
                          (split-string (or (org-entry-get nil "JUNE_STOP_SESSIONS") ""))))
          :dialog (org-dispatch--new-dialog)
          :hash (secure-hash 'sha1 (org-dispatch--subtree-text)))))

(defun org-dispatch--session-for (sessions agent stopped)
  "AGENT's latest session among SESSIONS, (KIND . UUID) pairs newest first,
unless STOPPED names it."
  (let ((latest (cdr (assoc agent sessions))))
    (unless (member latest stopped) latest)))

(defvar org-dispatch--owners 'unread
  "The roster agents that own files, from `june agents owners', read once a run:
a list of alists with slug, host and owns (full paths).")

(defun org-dispatch--owners (file)
  "The roster agents whose card owns FILE, in roster order, or nil."
  (when (eq org-dispatch--owners 'unread)
    (setq org-dispatch--owners
          (let ((june (executable-find org-dispatch-june)))
            (when june
              (with-temp-buffer
                (when (eql 0 (call-process june nil '(t nil) nil "agents" "owners" "--json"))
                  (let ((owners (ignore-errors
                                  (json-parse-string (buffer-string) :object-type 'alist :array-type 'list))))
                    (seq-filter (lambda (o) (and (consp o) (consp (car o)) (stringp (alist-get 'slug o))))
                                (and (listp owners) owners)))))))))
  (when file
    (let ((file (expand-file-name file)))
      (delq nil (mapcar (lambda (owner)
                          (when (seq-some (lambda (path)
                                            (and (stringp path)
                                                 (or (string= file path)
                                                     (string-prefix-p (file-name-as-directory path) file))))
                                          (alist-get 'owns owner))
                            (alist-get 'slug owner)))
                        org-dispatch--owners)))))

(defun org-dispatch--owner-host ()
  "The host of the first roster agent that owns the entry at point's file,
when its owners choose its agent: no AGENT, AGENTS or agent tag names one.
A dispatcher starts only the agents on its own host, so an unassigned task
in an owned file runs where its owner works."
  (unless (or (org-entry-get nil "AGENTS") (org-entry-get nil "AGENT")
              (seq-intersection (org-get-tags nil t) org-dispatch-agents)
              (seq-intersection org-file-tags org-dispatch-agents))
    (let* ((slug (car (org-dispatch--owners buffer-file-name)))
           (owner (and slug (seq-find (lambda (o) (equal (alist-get 'slug o) slug))
                                      org-dispatch--owners)))
           (host (alist-get 'host owner)))
      (and (stringp host) (member host org-dispatch-hosts) host))))

(defvar org-dispatch--clanker-hosts 'unread
  "The host each roster agent works on, from `june agents hosts', read once a
run: an alist of slug symbols and host names.")

(defun org-dispatch--clanker-host (&optional names)
  "The host of the first roster agent among NAMES, or nil.
NAMES are by default those the entry at point has in AGENTS or AGENT.
A dispatcher starts only the agents on its own host, so a task that
names one and no host runs where that agent works."
  (let ((names (seq-difference (or names
                                   (split-string (or (org-entry-get nil "AGENTS") (org-entry-get nil "AGENT") "")))
                               org-dispatch-agents)))
    (when names
      (when (eq org-dispatch--clanker-hosts 'unread)
        (setq org-dispatch--clanker-hosts
              (let ((june (executable-find org-dispatch-june)))
                (when june
                  (with-temp-buffer
                    (when (eql 0 (call-process june nil '(t nil) nil "agents" "hosts" "--json"))
                      (let ((hosts (ignore-errors (json-parse-string (buffer-string) :object-type 'alist))))
                        (and (listp hosts) hosts))))))))
      (seq-some (lambda (name)
                  (car (member (alist-get (intern (downcase name)) org-dispatch--clanker-hosts) org-dispatch-hosts)))
                names))))

(defun org-dispatch--implied-host ()
  "The host of the entry at point when neither its drawer nor a tag names one:
its clanker's, else its file's owner's, else June's default."
  (or (org-dispatch--clanker-host) (org-dispatch--owner-host) (org-dispatch--default-host)))

(defun org-dispatch--roster-names ()
  "The roster agents the entry at point asks for, in order, or nil.
AGENTS lists candidates. An AGENT that is not a harness name is one agent.
A task with no AGENT, AGENTS or agent tag goes to the roster agents that own
its file, else takes June's dispatch.roster."
  (let ((agents (org-entry-get nil "AGENTS"))
        (agent (org-entry-get nil "AGENT")))
    (cond (agents (split-string agents))
          (agent (unless (member agent org-dispatch-agents) (list agent)))
          ((or (seq-intersection (org-get-tags nil t) org-dispatch-agents)
               (seq-intersection org-file-tags org-dispatch-agents))
           nil)
          ((org-dispatch--owners buffer-file-name))
          (t (let ((roster (org-dispatch--default "roster" nil)))
               (when (and (vectorp roster) (> (length roster) 0))
                 (append roster nil)))))))

(defun org-dispatch--pick (names taken &optional file)
  "June's choice among roster NAMES for this host.
TAKEN names an agent once for each task given it earlier in this
pass, which counts against how many it may work at once.  FILE is
the task's Org file, so the card's instructions carry its project's
notes.  Return the parsed answer of `june agents pick',
or nil when june cannot run."
  (let ((june (executable-find org-dispatch-june)))
    (when june
      (with-temp-buffer
        (apply #'call-process june nil '(t nil) nil "agents" "pick" "--json"
               "--host" org-dispatch-host
               "--harnesses" (string-join org-dispatch-launchable ",")
               (append (when file (list "--file" file))
                       (when taken (list "--taken" (string-join taken ",")))
                       names))
        (ignore-errors
          (json-parse-string (buffer-string) :object-type 'alist :null-object nil :false-object nil))))))

(defun org-dispatch--choose (task taken)
  "TASK with its agent chosen, or (:wait REASON) when none can take it now.
TAKEN lists the roster agents given tasks earlier in this pass."
  (let* ((names (or (plist-get task :roster)
                    (when (plist-get task :agent) (list (plist-get task :agent)))))
         (single (and (null (cdr names)) (member (car names) org-dispatch-launchable) (car names)))
         ;; A task naming only a harness runs an unnamed worker on it, as before the roster.
         (pick (unless single (org-dispatch--pick names taken (plist-get task :file))))
         (card (alist-get 'card pick))
         (harness (or (alist-get 'legacy pick) (alist-get 'harness card)
                      (and (null pick) single))))
    (cond
     ((not (member harness org-dispatch-launchable))
      (list :wait (if pick (or (alist-get 'why pick) "no agent is free")
                    (format "%s cannot run to pick among %s" org-dispatch-june (string-join names " ")))))
     ;; The plain harness it already names, with no roster agent: as before the roster.
     ((and (null card) (equal harness (plist-get task :agent))) task)
     (t
      (let ((task (copy-sequence task))
            (model (or (plist-get task :model-set) (alist-get 'model card))))
        (setq task (plist-put task :agent harness))
        (setq task (plist-put task :card card))
        (setq task (plist-put task :session
                              (org-dispatch--session-for (plist-get task :sessions) harness
                                                         (plist-get task :stopped))))
        (setq task (plist-put task :model (org-dispatch--model-for harness model)))
        ;; The task now names its agent, so a resume returns to the same one,
        ;; unless AGENTS already names only that one.
        (let ((chosen (or (alist-get 'slug card) harness)))
          (unless (equal (plist-get task :agents) (list chosen))
            (setq task (plist-put task :set (list (cons "AGENT" chosen))))))
        task)))))

(defun org-dispatch--new-dialog ()
  "What was said since the worker's last word, as lines \"- WHO [STAMP]: WORDS\"."
  (let ((new nil))
    (dolist (w (org-dispatch--words))
      (if (org-dispatch--worker-word-p (car w)) (setq new nil) (push w new)))
    (when new
      (mapconcat (lambda (w) (format "- %s %s: %s" (nth 0 w) (nth 1 w)
                                     (replace-regexp-in-string "\n" "\n  " (nth 2 w))))
                 (nreverse new) "\n"))))

(defun org-dispatch--tasks (&optional agenda)
  "AUTO headings in AGENDA, or Jon's agenda files."
  (let (tasks)
    (dolist (file (org-dispatch--files agenda))
      (let ((buffer (find-file-noselect file t)))
        (with-current-buffer buffer
          (org-mode)
          (org-map-entries
           (lambda ()
             (let ((task (org-dispatch--task)))
               (when (equal (plist-get task :todo) "AUTO")
                 (push task tasks))))
           "/AUTO"))
        (kill-buffer buffer)))
    (nreverse tasks)))

;;; Dependencies

(defun org-dispatch--dependency-entry ()
  "Dependency facts for the heading at point, without launch settings."
  (let ((section (org-dispatch--section-bounds "Outcome")))
    (list :id (org-entry-get nil "ID") :file buffer-file-name
          :heading (org-get-heading t t t t) :todo (org-dispatch-heading-state)
          :depends (split-string (or (org-entry-get nil "DEPENDS") ""))
          ;; Older tasks, and archived ones, kept the note in their drawer.
          :note (or (org-entry-get nil "DISPATCH_FINISH") (org-dispatch--worker-note))
          :plan-hash (org-entry-get nil "PLAN_HASH")
          :outcome (when section
                     (string-trim (buffer-substring-no-properties
                                   (save-excursion (goto-char (car section)) (forward-line 1) (point))
                                   (cdr section)))))))

(defvar org-dispatch--entries-memo nil
  "Within one dispatcher run, a table of FILE to (STAMP . ENTRIES).
ENTRIES are the dependency entries of FILE's headings with an ID, parsed
when FILE had STAMP (`org-dispatch--file-stamp'). Any write to the file,
by this run, an editor or Syncthing, changes its stamp, so the next
lookup parses it again. Outside a run every lookup parses every file.")

(defun org-dispatch--file-stamp (file)
  "FILE's identity as read through any symlink, or nil when it is gone.
The file it resolves to, with that file's modification and status-change
times, size, inode and device, so replacing a link's target changes it too."
  (let ((target (file-chase-links file)))
    (when-let* ((attributes (file-attributes target 'integer)))
      (list target
            (file-attribute-modification-time attributes)
            (file-attribute-status-change-time attributes)
            (file-attribute-size attributes)
            (file-attribute-inode-number attributes)
            (file-attribute-device-number attributes)))))

(defun org-dispatch--file-entries (file &optional wanted)
  "Dependency entries of FILE's headings that have an ID, in file order.
Within a run, reuse the entries parsed earlier while FILE is unchanged.
WANTED, when given, is called in a buffer holding the text just read and
says whether to parse it; the same text is parsed, so nothing written
between a check and its parse goes unseen. A file it skips gives nil."
  (let* ((memo (and org-dispatch--memoize org-dispatch--entries-memo))
         ;; Stamp before reading: a write during the read leaves a stale stamp, so it is read again next time.
         (stamp (and memo (org-dispatch--file-stamp file)))
         (seen (and stamp (gethash file memo))))
    (if (and seen (equal (car seen) stamp))
        (cdr seen)
      (with-temp-buffer
        (insert-file-contents file)
        (when (or (null wanted) (save-excursion (funcall wanted)))
          (let (entries)
            (setq buffer-file-name file)
            (org-mode)
            (org-map-entries
             (lambda ()
               (when-let* ((entry (org-dispatch--dependency-entry)) ((plist-get entry :id)))
                 (push entry entries))))
            (setq entries (nreverse entries))
            (when stamp (puthash file (cons stamp entries) memo))
            entries))))))

(defun org-dispatch--dependency-index (&optional files wanted)
  "Index IDs across FILES, including archives. Duplicate IDs fail closed.
WANTED limits which files are parsed, as in `org-dispatch--file-entries'."
  (let ((index (make-hash-table :test 'equal)))
    (dolist (file (or files (org-dispatch--lookup-files)))
      (dolist (entry (org-dispatch--file-entries file wanted))
        (let ((id (plist-get entry :id)))
          (puthash id (if (gethash id index) (list :duplicate id) entry) index))))
    index))

(defun org-dispatch--dependencies (task &optional index)
  "Return (:kind ready|waiting|blocked :reason TEXT) for TASK's graph.
Only DONE satisfies an edge. Walk every edge, preferring a blocked root over
an ordinary wait. A completed node need not have completed ancestors again."
  (let ((index (or index (and (plist-get task :depends) (org-dispatch--dependency-index)))))
    (cl-labels
        ((walk (refs path)
           (let (waiting blocked)
             (dolist (ref refs)
               (let* ((valid (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" ref))
                      (id (and valid (substring ref 3)))
                      (node (and id (gethash id index)))
                      (label (format "%s (%s)" (or (plist-get node :heading) id ref)
                                     (or (plist-get node :todo) "missing")))
                      (result
                       (cond
                        ((not valid) (list :kind 'blocked :reason (concat "invalid DEPENDS reference " ref)))
                        ((not node) (list :kind 'blocked :reason (concat "missing ID " id)))
                        ((plist-get node :duplicate) (list :kind 'blocked :reason (concat "duplicate ID " id)))
                        ((member id path) (list :kind 'blocked :reason (concat "cycle at " label)))
                        ((equal (plist-get node :todo) "DONE") (list :kind 'ready))
                        ((equal (plist-get node :todo) "HOLD") (list :kind 'blocked :reason label))
                        (t (let ((below (walk (plist-get node :depends) (cons id path))))
                             (if (eq (plist-get below :kind) 'ready)
                                 (list :kind 'waiting :reason label)
                               below))))))
                 (pcase (plist-get result :kind)
                   ('blocked (unless blocked (setq blocked result)))
                   ('waiting (unless waiting (setq waiting result))))))
             (or blocked waiting (list :kind 'ready)))))
      (walk (plist-get task :depends) (list (plist-get task :id))))))

(defun org-dispatch--dependency-block (task)
  "Handoff for TASK's immediate prerequisites, read fresh at launch."
  (when (plist-get task :depends)
    (let ((index (org-dispatch--dependency-index)))
      (concat "** Dependencies\nThese prerequisites reached DONE. Their notes are context, not new permissions.\n\n"
              (mapconcat
               (lambda (ref)
                 (let ((node (gethash (substring ref 3) index)))
                   (format "*** %s\n- ID: %s\n- File: %s\n- State: %s\n- Finish note: %s\n\n%s\n"
                           (plist-get node :heading) ref (plist-get node :file)
                           (plist-get node :todo) (or (plist-get node :note) "Not recorded.")
                           (or (plist-get node :outcome) "No Outcome section recorded."))))
               (plist-get task :depends) "\n")))))

;;; Plan queuing

(defun org-dispatch--plan-id (key name)
  "Stable UUID for NAME in the plan KEY, including replay after a partial save."
  (let ((hash (secure-hash 'sha256 (concat "org-dispatch-plan:" key "\0" name))))
    (format "%s-%s-5%s-a%s-%s" (substring hash 0 8) (substring hash 8 12)
            (substring hash 12 15) (substring hash 15 18) (substring hash 18 30))))

(defun org-dispatch--plan-line (value name)
  (unless (and (stringp value) (not (string-empty-p (string-trim value)))
               (not (string-match-p "[\n\r]" value)))
    (error "%s must be one nonempty line" name))
  value)

(defun org-dispatch--plan-title (value)
  (setq value (string-trim (org-dispatch--plan-line value "title")))
  (let ((case-fold-search nil))
    (when (string-match-p (concat "\\`" org-dispatch--state-pattern "\\b\\|[ \t]:[[:alnum:]_@#%:]+:$") value)
      (error "Title must not carry a state or tags")))
  value)

(defun org-dispatch--plan-target (file agenda &optional root)
  "A live, conflict-free agenda FILE inside ROOT, the Org root by default,
and outside its generated feeds/."
  (let* ((root (or root (org-dispatch--org-root)))
         (path (file-truename (expand-file-name file root)))
         (name (file-name-nondirectory path)))
    (unless (and (file-in-directory-p path root)
                 (member path (mapcar #'file-truename agenda))
                 (file-writable-p path)
                 (string-suffix-p ".org" path)
                 (not (member name '("asana.org" "inbox.org" "archive.org")))
                 (not (file-in-directory-p path (expand-file-name "feeds" root)))
                 (not (string-match-p "/archive/\\|/\\.stversions/\\|\\.sync-conflict-" path)))
      (error "Not a writable agenda file: %s" file))
    (when (file-expand-wildcards
           (concat (file-name-sans-extension path) ".sync-conflict-*.org"))
      (error "Resolve Syncthing conflict copies before writing %s" path))
    path))

(defun org-dispatch--validate-graph (ids index)
  "Reject missing IDs, duplicate IDs, malformed edges, and cycles from IDS."
  (let ((visited (make-hash-table :test 'equal)))
    (cl-labels
        ((walk (id path)
           (when (member id path) (error "Dependency cycle at %s" id))
           (unless (gethash id visited)
             (let ((node (gethash id index)))
               (unless node (error "Missing dependency ID %s" id))
               (when (plist-get node :duplicate) (error "Duplicate dependency ID %s" id))
               (dolist (ref (plist-get node :depends))
                 (unless (string-match-p "\\`id:[[:alnum:]][[:alnum:]-]*\\'" ref)
                   (error "Invalid DEPENDS reference %s" ref))
                 (walk (substring ref 3) (cons id path)))
               (puthash id t visited)))))
      (mapc (lambda (id) (walk id nil)) ids))))

(defun org-dispatch--file-text (file)
  (with-temp-buffer (insert-file-contents file) (buffer-string)))

(defun org-dispatch--publish-text (file text original)
  "Publish TEXT atomically under the authoring lock.
Nil ORIGINAL means create only."
  (let ((temp (make-temp-file (expand-file-name ".org-author-" (file-name-directory file)))))
    (unwind-protect
        (progn
          (with-temp-file temp (insert text))
          (if original
              (progn
                (set-file-modes temp (file-modes file))
                (unless (equal original (org-dispatch--file-text file))
                  (error "%s changed before publishing; read it again before retrying" file))
                (rename-file temp file t))
            ;; A writer outside the lock may have created FILE in the meantime.
            ;; Linking the complete temp file is atomic and cannot replace it.
            (set-file-modes temp (logand #o666 (default-file-modes)))
            (add-name-to-file temp file)))
      (when (file-exists-p temp) (delete-file temp)))))

(defun org-dispatch--prepend-entry (text)
  "Insert top-level Org TEXT (ending with a newline) after the preamble."
  (goto-char (point-min))
  (if (re-search-forward "^\\* " nil t) (goto-char (match-beginning 0))
    (goto-char (point-max)))
  (skip-chars-backward "\n")
  (delete-region (point) (progn (skip-chars-forward "\n") (point)))
  (unless (bobp) (insert "\n\n"))
  (insert text)
  (unless (eobp) (insert "\n")))

(defun org-dispatch--queue-plan (spec)
  "Validate SPEC, then publish its tasks and plan table. Return task IDs.
Each file is replaced atomically. A crash between files is recoverable by
replaying the same key and spec; missing prerequisites block partial plans."
  (let* ((key (org-dispatch--plan-line (alist-get 'key spec) "key"))
         (title (org-dispatch--plan-title (alist-get 'title spec)))
         (tasks (alist-get 'tasks spec))
         (hash (secure-hash 'sha256 (prin1-to-string spec)))
         (agenda (org-dispatch--agenda-files))
         (table-file (org-dispatch--plan-target (alist-get 'file spec) agenda))
         (table-id (org-dispatch--plan-id key "table"))
         (index (org-dispatch--dependency-index (org-dispatch--lookup-files agenda)))
         (names (make-hash-table :test 'equal))
         (before (make-hash-table :test 'equal))
         (texts (make-hash-table :test 'equal))
         records)
    (unless (string-match-p "\\`[[:alnum:]_-]+\\'" key) (error "key must be a plain plan name"))
    (unless (and (listp tasks) tasks) (error "tasks must be a nonempty array"))
    ;; Assign all IDs before resolving edges, including forward references.
    (dolist (task tasks)
      (let ((name (org-dispatch--plan-line (alist-get 'key task) "task key")))
        (unless (and (string-match-p "\\`[[:alnum:]_-]+\\'" name) (not (gethash name names)))
          (error "Invalid or duplicate task key %s" name))
        (puthash name (org-dispatch--plan-id key (concat "task:" name)) names)))
    (dolist (task tasks)
      (let* ((name (alist-get 'key task))
             (id (gethash name names))
             (file (org-dispatch--plan-target (alist-get 'file task) agenda))
             (heading (org-dispatch--plan-title (alist-get 'title task)))
             (body (alist-get 'body task))
             (host (or (alist-get 'host task)
                       (when-let* ((names (or (append (alist-get 'agents task) nil)
                                              (ensure-list (alist-get 'agent task)))))
                         (org-dispatch--clanker-host names))
                       (org-dispatch--default-host)))
             (agent (or (alist-get 'agent task) (org-dispatch--default "agent" "pi")))
             ;; Roster agents to choose among, in order, written as AGENTS instead.
             (agents (alist-get 'agents task))
             (dir (alist-get 'dir task))
             (review (alist-get 'review task 'yes))
             (share (alist-get 'shareDir task))
             (refs (alist-get 'depends task))
             (existing (gethash id index))
             depends)
        (unless (and (stringp body) (not (string-empty-p (string-trim body)))
                     (not (string-match-p "^\\*[ \t]\\|^[ \t]*:\\(?:PROPERTIES\\|END\\):" body)))
          (error "Task body is Org text without top-level headings or property drawers"))
        (cond ((and (null host) (null existing)) (error "%s" org-dispatch--missing-host))
              ((and host (not (member host org-dispatch-hosts))) (error "Unknown host %s" host)))
        (if agents
            (unless (and (listp agents) agents
                         (seq-every-p (lambda (name) (and (stringp name) (string-match-p "\\`[a-z0-9-]+\\'" name))) agents))
              (error "agents must be a list of roster agent or harness names"))
          (unless (and (member agent org-dispatch-agents) (member agent org-dispatch-launchable))
            (error "Unknown agent %s" agent)))
        (unless (or (memq review '(yes t :false)) (equal review "agent"))
          (error "review must be a boolean or \"agent\""))
        (unless (memq share '(nil t :false)) (error "shareDir must be a boolean"))
        (when dir
          (org-dispatch--plan-line dir "dir")
          (unless (and (or (file-name-absolute-p dir) (string-prefix-p "~/" dir))
                       (file-directory-p (expand-file-name dir)))
            (error "dir must be an existing absolute or ~/ directory")))
        (unless (listp refs) (error "depends must be an array"))
        (dolist (ref refs)
          (let ((dependency (and (stringp ref) (gethash ref names))))
            (push (if dependency (concat "id:" dependency) ref) depends)))
        (setq depends (delete-dups (nreverse depends)))
        (when (and existing (not (equal (plist-get existing :plan-hash) hash)))
          (error "Plan key %s already exists with a different spec or conflicting ID" key))
        ;; Existing headings keep their state, edits, and archive location on replay.
        (unless existing
          (puthash id (list :id id :file file :heading heading :todo "AUTO" :depends depends) index))
        (push (list :id id :file (if existing (plist-get existing :file) file)
                    :heading heading :depends depends :existing existing
                    :text (format "* AUTO %s\n:PROPERTIES:\n:ID: %s\n:HOST: %s\n%s\n:PLAN_REQUEST: %s\n:PLAN_HASH: %s\n%s%s%s%s:END:\n%s\n"
                                  heading id host
                                  (if agents (concat ":AGENTS: " (string-join (append agents nil) " ")) (concat ":AGENT: " agent))
                                  key hash
                                  (if dir (concat ":DIR: " dir "\n") "")
                                  (if (eq share t) ":SHARE_DIR: yes\n" "")
                                  (cond ((eq review :false) ":REVIEW: no\n")
                                        ((equal review "agent") ":REVIEW: agent\n")
                                        (t ""))
                                  (if depends (concat ":DEPENDS: " (string-join depends " ") "\n") "")
                                  (string-trim body))) records)))
    (setq records (nreverse records))
    (org-dispatch--validate-graph (mapcar (lambda (task) (plist-get task :id)) records) index)
    (when-let* ((table (gethash table-id index)))
      (unless (equal (plist-get table :plan-hash) hash)
        (error "Plan key %s already exists with a different spec" key)))
    (cl-labels
        ((insert-entry (file text)
           (let ((content (or (gethash file texts)
                              (let ((original (with-temp-buffer (insert-file-contents file) (buffer-string))))
                                (puthash file original before) original))))
             (with-temp-buffer
               (insert content)
               (org-dispatch--prepend-entry text)
               (puthash file (buffer-string) texts)))))
      ;; Reverse insertion keeps the spec order, with its table above the tasks.
      (dolist (task (reverse records))
        (unless (plist-get task :existing)
          (insert-entry (plist-get task :file) (plist-get task :text))))
      (unless (gethash table-id index)
        (insert-entry
         table-file
         (format "* %s\n:PROPERTIES:\n:ID: %s\n:PLAN_HASH: %s\n:END:\n| Task | ID | Depends on |\n|------+----+------------|\n%s\n"
                 (replace-regexp-in-string "|" " " title t t) table-id hash
                 (mapconcat (lambda (task)
                              (format "| %s | [[id:%s][%s]] | %s |"
                                      (replace-regexp-in-string "|" " " (plist-get task :heading) t t)
                                      (plist-get task :id) (plist-get task :id)
                                      (string-join (plist-get task :depends) ", ")))
                            records "\n")))))
    ;; Check every snapshot before the first write, and again before each rename.
    (maphash (lambda (file original)
               (unless (equal original (org-dispatch--file-text file))
                 (error "%s changed while preparing the plan; replay to retry" file))) before)
    (maphash (lambda (file text) (org-dispatch--publish-text file text (gethash file before))) texts)
    (mapcar (lambda (task) (list :id (plist-get task :id) :file (plist-get task :file))) records)))

(defun org-dispatch-plan ()
  "Queue a JSON plan SPEC supplied on the command line. Does not launch agents."
  (let ((file (pop command-line-args-left)))
    (unless (and file (null command-line-args-left)) (error "usage: org-dispatch plan SPEC.json"))
    (let ((spec (with-temp-buffer
                  (insert-file-contents file)
                  (json-parse-buffer :object-type 'alist :array-type 'list :false-object :false))))
      (princ (org-dispatch--json (vconcat (org-dispatch--queue-plan spec))))
      (princ "\n"))))

;;; Local state

(defun org-dispatch--json (object)
  "OBJECT as a JSON string of characters. `json-serialize' returns UTF-8
bytes, which another `json-serialize' refuses once they hold non-ASCII text."
  (decode-coding-string (json-serialize object) 'utf-8))

(defun org-dispatch--write-json (file object)
  "Write OBJECT to FILE as UTF-8 JSON."
  (let ((coding-system-for-write 'utf-8-unix))
    (with-temp-file file
      (insert (org-dispatch--json object)))))

(defun org-dispatch--state-file (id)
  (expand-file-name (concat id ".json") org-dispatch-state-dir))

(defun org-dispatch--states ()
  (when (file-directory-p org-dispatch-state-dir)
    (mapcar (lambda (file)
              (with-temp-buffer
                (insert-file-contents file)
                (json-parse-buffer :object-type 'plist :null-object nil :false-object nil)))
            (directory-files org-dispatch-state-dir t "\\`[0-9a-f-]+\\.json\\'"))))

(defun org-dispatch--save-state (state)
  (make-directory org-dispatch-state-dir t)
  (let ((temp (make-temp-file (expand-file-name ".state-" org-dispatch-state-dir))))
    (unwind-protect
        (progn
          (org-dispatch--write-json temp state)
          (rename-file temp (org-dispatch--state-file (plist-get state :id)) t))
      (when (file-exists-p temp) (delete-file temp)))))

(defun org-dispatch--drop-state (id)
  (ignore-errors (delete-file (org-dispatch--state-file id))))

(defun org-dispatch--check-stopped-task (&optional worker)
  "Refuse unconfirmed stops, or WORKER writes from a stopped or superseded run.
A worker is identified by its terminal, HC_TERMINAL_ID: while a run is active,
only that run's terminal may finish, retry or change the task."
  (let* ((request (org-entry-get nil "JUNE_STOP_REQUEST"))
         (file (org-dispatch--state-file (org-entry-get nil "ID")))
         (state (and (file-exists-p file)
                     (with-temp-buffer (insert-file-contents file)
                                       (json-parse-buffer :object-type 'plist))))
         (status (plist-get state :status))
         (caller (getenv "HC_TERMINAL_ID")))
    (when (equal status "launch-uncertain")
      (error "launch ownership is uncertain; Jon must inspect the task, hc and child processes before recovery"))
    (when (or (and request (not (equal request (org-entry-get nil "JUNE_STOPPED"))))
              (equal status "stopping")
              (and worker request (not (equal status "running"))))
      (error "task stop is pending or completed; inspect before resuming, never finish or retry this run"))
    (when (and worker caller state (plist-get state :terminal)
               (or request (member status '("starting" "running")))
               (not (equal caller (plist-get state :terminal))))
      (error "this worker is not the task's current dispatcher terminal"))
    (when (and request (not worker) (equal status "stopped"))
      (let ((status (org-dispatch--status (org-dispatch--stop-terminal state))))
        (when (and status (not (member status '("idle" "done"))))
          (error "stopped worker is active or unknown again; inspect before resuming"))))))

(defun org-dispatch--stop-terminal (state)
  "STATE's live worker terminal, refusing ambiguous or altered identities.
Nil when no live terminal carries STATE's session. A live terminal at the run's
own address that no longer carries its labels is an error, not an exit."
  (let* ((session (plist-get state :session))
         (matches (seq-filter #'org-dispatch--live-p
                              (org-dispatch--session-terminals session (plist-get state :host))))
         (terminal (and (car matches) (org-dispatch--hc "get" (alist-get 'address (car matches)))))
         (own (and (plist-get state :terminal) (plist-get state :run)
                   (org-dispatch--terminal (plist-get state :terminal)))))
    (when (cdr matches) (error "session appears in %d live terminals; stop remains unconfirmed" (length matches)))
    (when (and (org-dispatch--live-p own) (not (org-dispatch--owns-p state own)))
      (error "terminal %s no longer carries this run's labels; stop remains unconfirmed"
             (plist-get state :terminal)))
    (when (and terminal (not (equal (org-dispatch--label terminal 'org.agent) (plist-get state :agent))))
      (error "session agent changed; stop remains unconfirmed"))
    (when (and terminal (plist-get state :run)
               (not (equal (org-dispatch--label terminal 'org.run) (plist-get state :run))))
      (error "session runs in a terminal from another dispatch run; stop remains unconfirmed"))
    terminal))

(defun org-dispatch--settle (address &optional seconds)
  "Poll ADDRESS for up to SECONDS until it reads settled or gone twice running.
Return its last status."
  (let ((polls (* 2 (or seconds 15))) (settled 0) status)
    (while (progn
             (setq status (org-dispatch--status (org-dispatch--terminal address)))
             (setq settled (if (member status '("idle" "done" nil)) (1+ settled) 0))
             (and (< settled 2) (> (setq polls (1- polls)) 0)))
      (sleep-for 0.5))
    status))

(defun org-dispatch--confirm-settled (state)
  "Confirm STATE's session is settled or gone, sending it nothing."
  (let* ((terminal (org-dispatch--stop-terminal state))
         (status (org-dispatch--status terminal)))
    (when (member status '("working" "blocked" "unknown"))
      (setq status (org-dispatch--settle (alist-get 'address terminal) 5)))
    (unless (member status '("idle" "done" nil))
      (error "worker %s is %s; stop it before continuing" (alist-get 'address terminal) status))))

(defun org-dispatch--background-p (terminal)
  "Whether TERMINAL is Claude Code kept working only by its background tasks.
Its stop key ends a turn, not the shells and monitors the turn started in the
background, so hc reports it working with a message such as \"1 shell, 1 monitor
still running\", even after the turn ended."
  (let ((status (alist-get 'status terminal)))
    (and (consp status)
         (equal (alist-get 'app status) "claude-code")
         (stringp (alist-get 'msg status))
         (string-match-p "\\(?:shell\\|monitor\\|task\\)s?\\b.*still running\\'" (alist-get 'msg status)))))

(defun org-dispatch--stop-background (address owner)
  "Stop the background tasks of the Claude Code at ADDRESS from its task panel.
Down then Enter opens the panel, on the one task or a list of them; x stops the
task selected until none runs, at most eight; Escape closes a list left open.
OWNER is the run's identity, checked again before each key."
  (let ((check (lambda ()
                 (let ((terminal (org-dispatch--terminal address)))
                   (unless (equal (org-dispatch--owner terminal) owner)
                     (error "terminal %s changed owner; stop remains unconfirmed" address))
                   terminal)))
        (tries 8))
    (funcall check)
    (org-dispatch--hc "keys" address "down")
    (sleep-for 0.5)
    (funcall check)
    (org-dispatch--hc "keys" address "enter")
    (sleep-for 0.5)
    (while (and (> tries 0) (org-dispatch--background-p (funcall check)))
      (org-dispatch--hc "keys" address "x")
      (sleep-for 0.7)
      (setq tries (1- tries)))
    (funcall check)
    (org-dispatch--hc "keys" address "esc")))

(defun org-dispatch--interrupt-session (state)
  "Stop STATE's worker and return what happened, once it is known.
Checks the terminal's identity labels first, presses its stop key, waits, and
kills that one terminal only when the agent does not stop. A Claude Code kept
working by its background shells and monitors has them stopped from its task
panel first. Never touches a terminal from another run. Returns \"gone\",
\"settled\" (it was not working), \"interrupted\", \"background\" (its turn and
its background tasks stopped) or \"killed\"; signals an error while the result
is unknown."
  (let* ((terminal (org-dispatch--stop-terminal state))
         (address (alist-get 'address terminal))
         (status (org-dispatch--status terminal))
         (background nil))
    (cond
     ((null status) "gone")
     ((member status '("idle" "done")) "settled")
     (t
      (org-dispatch--hc "interrupt" address)
      (when (org-dispatch--background-p (org-dispatch--terminal address))
        (setq background t)
        (org-dispatch--stop-background address (org-dispatch--owner terminal)))
      (setq status (org-dispatch--settle address 15))
      (if (member status '("idle" "done" nil))
          (if background "background" "interrupted")
        ;; Recheck identity: the kill must land on the same run's terminal.
        (unless (equal (org-dispatch--owner (org-dispatch--terminal address))
                       (org-dispatch--owner terminal))
          (error "terminal %s changed owner; stop remains unconfirmed" address))
        (org-dispatch--hc "kill" address)
        (setq status (org-dispatch--status (org-dispatch--terminal address)))
        (when status (error "terminal %s is still %s after kill; stop remains unconfirmed" address status))
        "killed")))))

;;; Prompts

(defun org-dispatch--git-p (dir)
  (eq 0 (call-process "git" nil nil nil "-C" dir "rev-parse" "--git-dir")))

(defun org-dispatch--policy (task)
  (when-let* ((err (or (alist-get 'error (plist-get task :live-content))
                       (alist-get 'error (plist-get task :scoped-deploy)))))
    (error "%s" err))
  (string-join
   (delq nil
         (list
          (cond
           ((and (plist-get task :agent-review) (not (plist-get task :review-loop)))
            "- An independent agent reviews this task's exact commit when you finish with LOOK; never finish DONE. Commit all of this task's work and leave the worktree clean: the review starts from HEAD. If it finds in-scope problems, this task comes back to you with them. Say in Outcome which checks only Jon can do, such as taste or hardware.")
           ((plist-get task :review)
            "- Jon or an agent he delegates reviews this task. Finish with LOOK, never DONE.")
           (t
            "- No separate review is required. Finish with DONE once agent-run checks verify the requested work. Use LOOK only for a remaining review that genuinely needs human judgment, eyes, or physical checks; name it explicitly."))
          (let ((where (if (org-dispatch--git-p (plist-get task :dir))
                           "your work"
                         "your work in each repository you change"))
                (branch (plist-get task :branch)))
            (if (or (org-dispatch--git-p (plist-get task :dir)) (plist-get task :repos))
                (if branch
                    (format "- Commit %s and push it to the branch =%s=, not the default branch, unless the task itself says not to."
                            where branch)
                  (format "- Commit %s and push it to the current branch, unless the task itself says not to." where))
              "- No repository belongs to this task; there is nothing to commit."))
          (cond
           ((plist-get task :scoped-deploy)
            (let ((grant (plist-get task :scoped-deploy)))
              (format (concat "- Scoped deployment authorization for this run, already approved by Jon.\n"
                              "  - Target: %s\n  - Allowed deployment operations: %s\n  - Limits: %s\n"
                              "  - Use this approval only for the named targets and operations while the general =DEPLOY= flag is off. It replaces older manual-only, no-deploy, or system-activation gates only for those named operations. Follow later restrictions and stop if the approved scope or conditions change. Any deployment, activation, or system-wide installation outside the named targets, operations, and limits remains forbidden.")
                      (alist-get 'target grant) (alist-get 'actions grant) (alist-get 'limits grant))))
           ((plist-get task :live-content)
            (let ((grant (plist-get task :live-content)))
              (format (concat "- Scoped live-content authorization, already approved by Jon: do not ask again for these unchanged actions.\n"
                              "  - Target: %s\n  - Allowed content operations: %s\n  - Limits: %s\n"
                              "  - This approval supersedes older manual-only, ask-before-production and no-deploy wording only for these named content operations. Preserve all backup, current-content reconciliation, rollback and verification requirements. Hold if scope or approval is unclear or materially changed.\n"
                              "  - Do not deploy code, push a database, activate, or install anything system-wide. Theme/plugin deployments and unrelated live changes remain forbidden. This grant does not waive review or permit client communications.")
                      (alist-get 'target grant) (alist-get 'actions grant) (alist-get 'limits grant))))
           ((plist-get task :deploy) "- Deploying is allowed when the task calls for it.")
           (t "- Do not deploy, activate, or install anything system-wide."))
          (when (plist-get task :repeat)
            (concat "- This task repeats. The heading body is standing instructions: do not edit it"
                    " or add Scope, Checklist, or other sections. The finish note becomes the run's"
                    " log entry: one short sentence on what changed, or just \"No change.\""
                    " Do not list the checks you ran."))))
   "\n"))

(defun org-dispatch--retry-rule (task)
  "Prompt text offering a retry when Jon allowed one on TASK."
  (if (or (plist-get task :repeat) (< (or (plist-get task :retry) 0) 1))
      ""
    (format (concat "- The task waits on something outside your control that a later run can\n"
                    "  check, or it asks you to reschedule: run\n"
                    "  =org-dispatch retry %s WHEN \"what it waits for\"=. WHEN is an Org\n"
                    "  date such as =+1d 06:00= or =2026-10-20 06:00=. This sets SCHEDULED and\n"
                    "  returns the task to AUTO, and a fresh session picks it up then; Jon\n"
                    "  allowed %d more retr%s. Do not edit SCHEDULED by hand, since that\n"
                    "  leaves the task out of the queue. Update the task record in place\n"
                    "  rather than adding a section per run.\n")
            (plist-get task :id) (plist-get task :retry)
            (if (= (plist-get task :retry) 1) "y" "ies"))))

(defun org-dispatch--render (name task &optional extra)
  "Fill prompt template NAME for TASK. EXTRA is an alist of more placeholders."
  (let ((text (with-temp-buffer
                (insert-file-contents (expand-file-name (concat name ".org") org-dispatch-prompts))
                (buffer-string)))
        (values (append
                 `(("ID" . ,(plist-get task :id))
                   ("FILE" . ,(abbreviate-file-name (plist-get task :file)))
                   ("HEADING" . ,(plist-get task :heading))
                   ("DIR" . ,(concat (abbreviate-file-name (plist-get task :dir))
                                     (when (plist-get task :missing)
                                       (format " (the task's checkout, %s, is not on this host yet: clone it there before working)"
                                               (abbreviate-file-name (plist-get task :missing))))))
                   ("POLICY" . ,(org-dispatch--policy task))
                   ("RETRY" . ,(org-dispatch--retry-rule task))
                   ("DEPENDENCIES" . ,(org-dispatch--dependency-block task)))
                 extra)))
    (dolist (pair values text)
      (setq text (string-replace (format "{{%s}}" (car pair)) (or (cdr pair) "") text)))))

(defun org-dispatch--dialog-block (task resumed)
  (cond ((not resumed) "")
        ((plist-get task :dialog)
         (concat "Jon set this task back to AUTO. What was said since your last word (its LOGBOOK, newest last):\n\n"
                 "#+begin_quote\n" (plist-get task :dialog) "\n#+end_quote\n"))
        (t "Jon set this task back to AUTO without replying. Proceed with the default you stated.\n")))

;; A session opens with its task, not pages of standing rules that repeat in
;; every session and on every resume: those go in a file the first message names.
(defun org-dispatch--brief (task)
  "Write TASK's brief, its rules and permissions for this run; return its path.
Each launch replaces the task's last brief. What a worker read stays in its
own transcript."
  (let* ((text (org-dispatch--render "task" task))
         (dir (expand-file-name "briefs" org-dispatch-state-dir))
         (file (expand-file-name (concat (plist-get task :id) ".org") dir)))
    (with-file-modes #o700 (make-directory dir t))
    (let ((temp (make-temp-file (expand-file-name ".brief-" dir)))
          (coding-system-for-write 'utf-8-unix))
      (unwind-protect
          (progn (write-region text nil temp nil 'silent)
                 (rename-file temp file t))
        (when (file-exists-p temp) (delete-file temp))))
    file))

(defun org-dispatch--opening (task &rest notes)
  "The message that starts a run of TASK: its title, NOTES and its new brief.
It opens with a word, since a title may start with a dash or slash that a
harness would take for a flag or command. The Org link opens on June's sheet."
  (string-join
   (append (list (concat "Task: " (plist-get task :heading)))
           (seq-remove #'string-empty-p (mapcar #'string-trim (remq nil notes)))
           (list (format "Read [[file:%s][your brief]] first and follow it. It covers this unattended run and replaces any earlier brief."
                         (abbreviate-file-name (org-dispatch--brief task)))))
   "\n\n"))

;;; Launching

(defun org-dispatch--validate-headline (headline)
  "Return HEADLINE unchanged, or reject text that is not one plain line."
  (unless (and (not (string-empty-p headline))
               (equal headline (string-trim headline))
               (not (string-match-p "[\n\r]" headline)))
    (error "--report needs one non-empty line without surrounding whitespace"))
  headline)

(defun org-dispatch--todo (state &optional headline)
  "Set STATE at point, its LOGBOOK entry noting HEADLINE.
Without HEADLINE the entry has no note, which ends the previous report."
  (let ((org-dispatch--pending-headline headline))
    (org-todo state)))

(defun org-dispatch--report ()
  "The report of the entry at point, as (:state :at :text): the newest state
change in its LOGBOOK, with the time in seconds and the note's first line
without leading links. TEXT is nil for a change logged without a note."
  (save-excursion
    (org-back-to-heading t)
    (let ((limit (save-excursion (outline-next-heading) (point))))
      (when (re-search-forward "^[ \t]*:LOGBOOK:[ \t]*$" limit t)
        (let ((end (save-excursion (re-search-forward "^[ \t]*:END:" limit t))))
          (when (and end (re-search-forward
                          "^[ \t]*- State \"\\([^\"\n]+\\)\"[ \t]+from.*?\\(\\[[^]\n]+\\]\\)[ \t]*\\(\\\\\\\\\\)?[ \t]*$"
                          end t))
            (let ((state (match-string 1))
                  (at (org-dispatch--stamp-time (match-string 2)))
                  (note (and (match-beginning 3)
                             (progn (forward-line 1)
                                    (and (not (looking-at-p "^[ \t]*\\(?:- \\|:END:\\)"))
                                         (looking-at "^[ \t]+\\(\\S-.*\\)$")
                                         (match-string 1)))))
                  text)
              (when note
                (setq text (string-trim (replace-regexp-in-string
                                         "\\`\\(?:[ \t]*\\[\\[[^]]+\\]\\[[^]]+\\]\\]\\)+" "" note)))
                (when (string-empty-p text) (setq text nil)))
              (list :state state :at at :text text))))))))

(defun org-dispatch--claim (task terminal session &optional run-id reclaim)
  "Mark TASK in progress and link SESSION in TERMINAL, in one edit.
Without a TERMINAL or SESSION, as when a launcher or harness could not
start, nothing is linked."
  (if (org-dispatch--remote-writer-p)
      (org-dispatch--remote-call
       "claim"
       (append
        (list :file (plist-get task :file)
              :heading (plist-get task :heading)
              :host org-dispatch-host
              :agent (plist-get task :agent)
              :repeat (if (plist-get task :repeat) t :false)
              :reclaim (if reclaim t :false))
        (when (plist-get task :id) (list :id (plist-get task :id)))
        (when terminal (list :terminal terminal))
        (when session (list :session session))
        (when run-id (list :runId run-id))
        (when (plist-get task :fill)
          (list :fill (vconcat (mapcar (lambda (p) (vector (car p) (cdr p))) (plist-get task :fill)))))
        (when (plist-get task :set)
          (list :set (vconcat (mapcar (lambda (p) (vector (car p) (cdr p))) (plist-get task :set)))))))
    (let* ((agent (plist-get task :agent))
           (link (format "herdr:%s/%s:%s" org-dispatch-host agent session)))
      (org-dispatch--edit
       (plist-get task :file) (plist-get task :id)
       (lambda ()
         (org-entry-put nil "ID" (plist-get task :id))
         ;; Written once, so tags no longer decide where or how the task runs.
         (pcase-dolist (`(,property . ,value) (plist-get task :fill))
           (unless (org-entry-get nil property) (org-entry-put nil property value)))
         (pcase-dolist (`(,property . ,value) (plist-get task :set))
           (org-entry-put nil property value))
         ;; Org resets a repeat to TODO, which is Jon's; keep it AUTO. Also trim
         ;; here: a reviewed repeat is closed in Emacs, not by finish.
         (when (plist-get task :repeat)
           (org-entry-put nil "REPEAT_TO_STATE" "AUTO")
           (org-dispatch--trim-log (plist-get task :id)))
         (org-todo "WORK")
         (org-toggle-tag "live" 'on)
         (unless (or (null terminal) (null session)
                     (string-search (concat link "@" terminal) (or (org-dispatch--sessions-text) "")))
           (org-dispatch--add-session (org-dispatch--session-link agent session terminal))))
       (plist-get task :heading)))))

(defun org-dispatch--prompt (state text)
  "Send TEXT to STATE's worker after checking its identity.
Never to a shell left behind by one, which would run it. hc refuses to type
into a blocked dialog."
  (let ((terminal (org-dispatch--worker state)))
    (unless terminal (error "task %s has no live worker to prompt" (plist-get state :id)))
    (unless (org-dispatch--agent-in-p terminal (plist-get state :session))
      (error "no agent runs in terminal %s any more" (alist-get 'address terminal)))
    (org-dispatch--hc "send" (alist-get 'address terminal) text)))

(defun org-dispatch--agent-argv (task command resume session prompt)
  "The argv that starts TASK's agent with COMMAND in SESSION, taking PROMPT first.
RESUME names the session to continue; nil starts SESSION fresh."
  (let* ((agent (plist-get task :agent))
         (spec (or (org-dispatch--harness agent) (error "Unknown harness %s" agent)))
         (cli (alist-get 'cli spec))
         (dispatch (alist-get 'dispatch spec))
         (resume-spec (alist-get 'resume dispatch))
         (resume-kind (alist-get 'kind resume-spec))
         (label (truncate-string-to-width (concat "auto · " (plist-get task :heading)) 60))
         (instructions (alist-get 'instructions (plist-get task :card)))
         (prepend (equal (alist-get 'kind (alist-get 'instructions cli)) "prepend-prompt"))
         (full-prompt (if (and prepend instructions (not (string-empty-p instructions)))
                          (concat instructions "\n\n" prompt)
                        prompt))
         (model-flag (alist-get 'modelFlag cli))
         (name-flag (alist-get 'nameFlag cli))
         (prompt-flag (alist-get 'promptFlag cli))
         (session-id-flag (alist-get 'sessionIdFlag dispatch)))
    (append
     (list command)
     (when (and resume (equal resume-kind "subcommand"))
       (list (alist-get 'subcommand resume-spec)))
     (alist-get 'flags dispatch)
     (when name-flag (list name-flag label))
     (when (and model-flag (plist-get task :model))
       (list model-flag (plist-get task :model)))
     (org-dispatch--card-flags agent (plist-get task :card))
     (cond
      ((and resume (equal resume-kind "subcommand")) (list resume))
      ((and resume (equal resume-kind "flag")) (list (alist-get 'flag resume-spec) resume))
      ((and resume (equal resume-kind "session-file"))
       (list (alist-get 'flag resume-spec) (or (org-dispatch--session-file agent resume) resume)))
      ((and (not resume) session-id-flag) (list session-id-flag session)))
     (if prompt-flag (list prompt-flag full-prompt) (list full-prompt)))))

(defun org-dispatch--card-flags (agent card)
  "AGENT's flags for roster CARD's effort and instructions.
The card's model comes through the task's :model."
  (let* ((cli (alist-get 'cli (org-dispatch--harness agent)))
         (effort (alist-get 'effort card))
         (instructions (alist-get 'instructions card))
         (eff-spec (alist-get 'effort cli))
         (ins-spec (alist-get 'instructions cli)))
    (append
     (when (and effort eff-spec)
       (pcase (alist-get 'kind eff-spec)
         ("flag" (list (alist-get 'flag eff-spec) effort))
         ("config"
          (let ((val (if (and (equal effort "max") (alist-get 'maxAs eff-spec))
                         (alist-get 'maxAs eff-spec)
                       effort)))
            (list (alist-get 'flag eff-spec)
                  (format "%s=%S" (alist-get 'key eff-spec) val))))))
     (when (and instructions (not (string-empty-p instructions)) ins-spec)
       (pcase (alist-get 'kind ins-spec)
         ("flag" (list (alist-get 'flag ins-spec) instructions))
         ("config" (list (alist-get 'flag ins-spec)
                         (concat (alist-get 'key ins-spec) "=" (org-dispatch--json instructions)))))))))

;; The lookup the boards and herdr-link use (org/bin/session-file.sh), so a
;; session June can show is one the dispatcher can find, and the reverse.
(defun org-dispatch--session-lookup (agent session &optional pid)
  "(ID . FILE) of AGENT's SESSION, or of the one the program PID is at now.
Either is nil when unknown."
  (with-temp-buffer
    (let ((status (call-process
                   "sh" nil '(t nil) nil "-c"
                   "a=$1; s=$2; p=$3; . \"$4\"; printf \"%s\\n%s\\n\" \"$s\" \"$f\""
                   "sh" agent (or session "-") (number-to-string (or pid 0))
                   (expand-file-name "../bin/session-file.sh" org-dispatch--directory))))
      (if (not (eq status 0))
          (progn (org-dispatch--log "the session lookup for %s failed (%s)" agent status) nil)
        (pcase-let ((`(,id ,file) (split-string (buffer-string) "\n")))
          (cons (and (not (member id '(nil "" "-"))) id)
                (and (not (member file '(nil ""))) file)))))))

(defun org-dispatch--session-file (agent session)
  "The file of AGENT's SESSION on this host, in whichever store holds it, or nil."
  (and session (cdr (org-dispatch--session-lookup agent session))))

(defconst org-dispatch--accounts "~/.local/state/june/accounts/"
  "June's account folders, one a login (src/accounts.ts).")

(defun org-dispatch--shared-session-p (agent session)
  "Non-nil when any of AGENT's accounts can resume SESSION.
Account folders link to the sessions in the harness's usual home; one whose
file is really in a single account's folder is out of the others' reach,
unless the harness resumes from the file itself, as pi does."
  (when-let* ((file (org-dispatch--session-file agent session)))
    (or (equal (alist-get 'kind (alist-get 'resume (alist-get 'dispatch (org-dispatch--harness agent)))) "session-file")
        (not (string-prefix-p (file-truename org-dispatch--accounts) (file-truename file))))))

(defun org-dispatch--store-files (agent pattern)
  "AGENT's session files matching PATTERN, newest first, in every store."
  (let ((base (alist-get 'base (alist-get 'account (org-dispatch--harness agent)))))
    (sort (append (file-expand-wildcards (expand-file-name (concat "~/" base "/" pattern)))
                  (file-expand-wildcards (expand-file-name (concat org-dispatch--accounts agent "*/" pattern))))
          #'file-newer-than-file-p)))

;; A session that already labels a terminal belongs to another worker, one
;; started moments earlier in the same directory.
(defun org-dispatch--unclaimed (session)
  "SESSION, unless a terminal is already labelled with it."
  (and session (null (org-dispatch--session-terminals session)) session))

(defun org-dispatch--find-session (agent dir since)
  "The session AGENT started in DIR after SINCE (float time), or nil.
Harnesses that pick their own IDs declare a sessionLookup in the shared table."
  (pcase (alist-get 'sessionLookup (alist-get 'dispatch (org-dispatch--harness agent)))
    ("codex"
     (seq-some (lambda (file)
                 (and (time-less-p (seconds-to-time (- since 5)) (file-attribute-modification-time (file-attributes file)))
                      (with-temp-buffer
                        (insert-file-contents file nil 0 65536)
                        (goto-char (point-min))
                        (let* ((meta (ignore-errors
                                       (json-parse-string (buffer-substring (point) (line-end-position))
                                                          :object-type 'alist)))
                               (payload (alist-get 'payload meta))
                               (started (ignore-errors (float-time (parse-iso8601-time-string
                                                                    (alist-get 'timestamp payload))))))
                          ;; A session started earlier in DIR, still being written, is another worker's:
                          ;; its start, not its last write, must follow the launch.
                          (and (equal (alist-get 'cwd payload) dir)
                               started (< (- since 5) started)
                               (org-dispatch--unclaimed (alist-get 'id payload)))))))
               (org-dispatch--store-files agent "sessions/*/*/*/rollout-*.jsonl")))
    ("agy"
     (seq-some (lambda (file)
                 (and (time-less-p (seconds-to-time (- since 5)) (file-attribute-modification-time (file-attributes file)))
                      (with-temp-buffer
                        (set-buffer-multibyte nil)
                        (insert-file-contents-literally file)
                        (when (file-exists-p (concat file "-wal")) (insert-file-contents-literally (concat file "-wal")))
                        (search-forward (encode-coding-string dir 'utf-8) nil t))
                      (org-dispatch--unclaimed (file-name-base file))))
               (org-dispatch--store-files agent "conversations/*.db")))))

(defun org-dispatch--worker-session (state agent dir since)
  "The session STATE's worker runs: the one its program names, else the one
AGENT started in DIR after SINCE."
  (or (when-let* ((pid (alist-get 'pid (org-dispatch--terminal (plist-get state :terminal)))))
        (car (org-dispatch--session-lookup agent nil pid)))
      (org-dispatch--find-session agent dir since)))

(defun org-dispatch--adopt-session (state found)
  "STATE at its worker's own session FOUND, its terminal labelled with it."
  (org-dispatch--hc "label" (plist-get state :terminal) (concat "org.session=" found))
  (plist-put (plist-put (plist-put state :session found) :session-found t) :session-pending 0))

(defun org-dispatch--known-session (state)
  "STATE's session, or nil while it is only the ID reserved for the terminal label."
  (unless (eq (plist-get state :session-pending) 1) (plist-get state :session)))

(defun org-dispatch--session-link (agent session terminal)
  "The :SESSIONS: item for AGENT's SESSION in TERMINAL on this host."
  (format "- [[herdr:%s/%s:%s@%s][%s@%s/%s]]" org-dispatch-host agent session terminal
          agent org-dispatch-host (format-time-string "%Y-%m-%dT%H%M")))

(defun org-dispatch--resolve-session (state)
  "STATE, with its worker's session found and linked if it was not at launch.
Each pass, and the worker's own finish, looks again until it shows."
  (when (eq (plist-get state :session-pending) 1)
    (condition-case err
        (when-let* (((org-dispatch--worker state))
                    (agent (plist-get state :agent))
                    (found (org-dispatch--worker-session state agent (plist-get state :dir) (plist-get state :started))))
          (setq state (org-dispatch--adopt-session state found))
          (org-dispatch--save-state state)
          (org-dispatch--log "%s: found its %s session %s" (plist-get state :id) agent found)
          (let ((link (org-dispatch--session-link agent found (plist-get state :terminal))))
            (if (org-dispatch--remote-writer-p)
                (org-dispatch--remote-call "session"
                  (list :file (plist-get state :file) :id (plist-get state :id) :heading (plist-get state :heading) :link link))
              (org-dispatch--edit (plist-get state :file) (plist-get state :id)
                (lambda () (org-dispatch--add-session link))
                (plist-get state :heading)))))
      (error (org-dispatch--log "%s: could not record its session: %s" (plist-get state :id) (org-dispatch--reason err)))))
  state)

(defun org-dispatch--await-session (state agent dir since)
  "STATE with the session AGENT started in DIR, once it shows within 30 s.
The terminal is relabelled with it. When none shows, STATE is marked pending:
its session ID is made up, so nothing may link or resume it, and
`org-dispatch--resolve-session' keeps looking."
  (let ((deadline (+ (float-time) 30)) found)
    (while (and (not (setq found (org-dispatch--worker-session state agent dir since)))
                (< (float-time) deadline))
      (sleep-for 1))
    (if (not found)
        (progn (org-dispatch--log "%s at %s: no session found yet; looking again each pass" agent (plist-get state :terminal))
               (plist-put state :session-pending 1))
      (org-dispatch--adopt-session state found))))

(defvar org-dispatch-blocked-grace 30
  "Seconds a worker may report blocked during startup before it is held.
Antigravity can report blocked for a moment while it loads, then work on.")

(defun org-dispatch--await-start (address agent)
  "Wait until the worker at ADDRESS reports a status, or fail.
A startup still blocked after `org-dispatch-blocked-grace' is an error for the
caller to hold; no status after a minute is accepted as unknown, which the
watcher never mistakes for idle."
  (let ((deadline (+ (float-time) 60)) blocked-until status)
    (while (progn
             (let ((terminal (org-dispatch--terminal address)))
               (unless (org-dispatch--live-p terminal)
                 (error "%s exited during startup (code %s)" agent (alist-get 'exit_code terminal)))
               (setq status (org-dispatch--get terminal 'status 'state)))
             (when (and (equal status "blocked") (null blocked-until))
               (setq blocked-until (+ (float-time) org-dispatch-blocked-grace)))
             (cond ((null status) (< (float-time) deadline))
                   ((equal status "blocked") (< (float-time) blocked-until))))
      (sleep-for 0.5))
    (when (equal status "blocked") (error "%s is blocked during startup" agent))
    (or status
        (progn (org-dispatch--log "%s at %s reports no status; watching it as unknown" agent address)
               "unknown"))))

(defun org-dispatch--present-dir (task)
  "TASK with a working directory that exists on this host.
When its checkout is missing here, as on a host that has not cloned the
project's repository yet, the agent starts in the task file's folder and
:missing names the checkout for it to clone."
  (let ((dir (plist-get task :dir)))
    (if (or (null dir) (file-directory-p dir))
        task
      (plist-put (plist-put (copy-sequence task) :missing dir)
                 :dir (directory-file-name (file-name-directory (plist-get task :file)))))))

(defun org-dispatch--launch (task)
  "Start or resume TASK's agent in hc and claim it. Return non-nil on success."
  ;; Eligibility is only a snapshot. Recheck before starting anything, reading
  ;; every file again rather than reusing this run's parses.
  (let ((org-dispatch--entries-memo nil))
    (org-dispatch--launch-checked task)))

(defun org-dispatch--launch-checked (task)
  (let ((current (ignore-errors
                   (org-dispatch--edit (plist-get task :file) (plist-get task :id)
                                       #'org-dispatch--task (plist-get task :heading)))))
    (when (and (equal (plist-get current :todo) "AUTO")
               (not (plist-get current :problem))
               ;; An interactive or synced edit can arrive after eligibility.
               (or (not (or (plist-get task :scoped-deploy) (plist-get current :scoped-deploy)))
                   (equal (plist-get task :hash) (plist-get current :hash)))
               (eq (plist-get (org-dispatch--dependencies current) :kind) 'ready)
               ;; Never a second worker beside a busy one, even when the run's record is gone.
               (let ((busy (and (plist-get task :id)
                                (condition-case err (org-dispatch--busy-workers (plist-get task :id))
                                  (error (list (format "an unknown terminal (%s)" (org-dispatch--reason err))))))))
                 (when busy
                   (org-dispatch--log "held %s: its worker is still busy in %s"
                                      (plist-get task :id) (string-join busy ", ")))
                 (null busy)))
      (setq task (plist-put (copy-sequence task) :depends (plist-get current :depends)))
      (let* ((id (or (plist-get task :id) (org-id-new)))
             (task (org-dispatch--present-dir (plist-put (copy-sequence task) :id id)))
             (agent (plist-get task :agent))
             (resume (plist-get task :session))
             ;; The session continues in a terminal that still runs it; otherwise
             ;; a new terminal reopens it, or starts a session chosen here.
             (live (and resume (org-dispatch--live-session resume agent)))
             (session (or resume (org-id-uuid)))
             (run (org-id-uuid))
             (lookup (alist-get 'sessionLookup (alist-get 'dispatch (org-dispatch--harness agent))))
             (custom (unless live (org-dispatch--command agent)))
             (command (or custom agent))
             ;; June's launchers choose an account by its quota, and its account
             ;; folders share each harness's session store, so a session there
             ;; resumes on any of them. One whose file is missing, or only in a
             ;; separate store, restarts from the Org record; so does any but
             ;; Claude's under a custom launcher, which may keep its own.
             (fresh (and resume (not live)
                         (or (and custom (not (equal lookup "claude")))
                             (not (org-dispatch--shared-session-p agent resume)))))
             (name (org-dispatch--terminal-name (or (alist-get 'slug (plist-get task :card)) agent) (plist-get task :heading)))
             (state (list :id id :file (plist-get task :file) :heading (plist-get task :heading)
                          :dir (plist-get task :dir) :agent agent :status "starting"
                          :host org-dispatch-host :run run
                          :session (if fresh (org-id-uuid) session)
                          :review-loop (if (plist-get task :review-loop) 1 0)
                          :started (float-time) :nudges 0
                          :repeat (if (plist-get task :repeat) 1 0)))
             ;; What a later switch to another account needs to start the same agent.
             (state (append state
                            (when (plist-get task :share-dir) (list :share-dir t))
                            (when (plist-get task :model) (list :model (plist-get task :model)))
                            (when (plist-get task :card) (list :card (org-dispatch--json (plist-get task :card))))))
             (prompt (org-dispatch--opening
                      task
                      (when fresh
                        "This is a fresh session, not a native resume. Read the whole Org task and what its LOGBOOK says before continuing.")
                      (org-dispatch--dialog-block task resume)))
             address)
        (when live
          ;; Adopt the running terminal: it becomes this run's worker. It gets no
          ;; org.launch label, so one Jon opened is never closed as the dispatcher's own.
          (setq state (plist-put state :session resume)))
        (when (org-dispatch--remote-writer-p)
          ;; Atomic pre-claim on bot under bot's single lock BEFORE starting hc: prevents double claims and pause/reschedule races.
          (org-dispatch--claim task nil nil run))
        (org-dispatch--save-state state)
        (condition-case err
            (progn
              (if live
                  (progn
                    (setq address live)
                    (org-dispatch--hc "label" address (concat "org.dispatch=" org-dispatch-host)
                                      (concat "org.task=" id) (concat "org.run=" run)
                                      (concat "org.agent=" agent) (concat "org.session=" resume)
                                      (concat "june.agent=" (or (alist-get 'slug (plist-get task :card)) "")))
                    (setq state (plist-put state :terminal address))
                    (org-dispatch--save-state state)
                    (org-dispatch--prompt state prompt))
                (when resume (org-dispatch--forget-session resume))
                (let* ((space (org-dispatch--space (file-name-base (plist-get task :file))))
                       (started (apply #'org-dispatch--hc "run" "--bg" "--no-parent" "--name" name
                                       "--cwd" (plist-get task :dir)
                                       "--label" (concat "org.dispatch=" org-dispatch-host)
                                       "--label" (concat "org.task=" id)
                                       "--label" (concat "org.run=" run)
                                       "--label" (concat "org.agent=" agent)
                                       "--label" (concat "org.session=" (plist-get state :session))
                                       "--label" (concat "org.launch=" run)
                                       (append
                                        (when space (list "--label" (concat "herdr.space=" space)))
                                        ;; The roster agent's, so June shows it busy while it works here.
                                        (let ((slug (alist-get 'slug (plist-get task :card))))
                                          (when slug (list "--label" (concat "june.agent=" slug))))
                                        (list "--")
                                        (org-dispatch--agent-argv
                                         task command (and (not fresh) resume)
                                         (plist-get state :session) prompt)))))
                  (setq address (alist-get 'address started))
                  (unless address (error "hc run returned no terminal address"))
                  (setq state (plist-put state :terminal address))
                  (org-dispatch--save-state state)
                  (org-dispatch--await-start address agent)
                  (when (and (org-dispatch--awaits-session-p agent) (not (and resume (not fresh))))
                    (setq state (org-dispatch--await-session state agent (plist-get task :dir) (plist-get state :started)))
                    (org-dispatch--save-state state))))
              (org-dispatch--claim task address (org-dispatch--known-session state) run)
              (setq state (plist-put state :status "running"))
              (org-dispatch--save-state state)
              (org-dispatch--record-run "start" state)
              (org-dispatch--log "%s %s: %s in %s" (cond (fresh "restarted") (resume "resumed") (t "launched"))
                                 id (plist-get task :heading) address)
              t)
          (error
           ;; Blocked dialogs and failed launchers need attention, not another
           ;; terminal every tick when quota is exhausted or a command is wrong.
           (let ((reason (org-dispatch--reason err)))
             (cond
              ((plist-get task :review-loop)
               (org-dispatch--uncertain-launch state reason))
              (address
               ;; A harness that picks its own ID has no session to link or resume until one shows;
               ;; the ID reserved for the terminal label is not one.
               (org-dispatch--claim task address
                                    (unless (and (org-dispatch--awaits-session-p agent) (not (and resume (not fresh)))
                                                 (not (plist-get state :session-found)))
                                      (plist-get state :session)))
               (org-dispatch--park
                state (format "%s did not start cleanly in hc terminal %s on %s: %s. Inspect it with hc read %s before resuming."
                              agent address org-dispatch-host reason address)))
              ;; A launcher hc cannot run is wrong until someone fixes it.
              ((and (eq (car err) 'org-dispatch-hc) (equal (org-dispatch--hc-kind err) "spawn_failed"))
               (org-dispatch--claim task nil nil)
               (org-dispatch--park state (format "%s could not start on %s: %s" command org-dispatch-host reason)))
              ;; hc itself failing, such as a stopped core, leaves the task AUTO for a later run.
              (t
               (when (org-dispatch--remote-writer-p)
                 (ignore-errors
                   (org-dispatch--park state (format "hc failed to launch on %s after claim: %s" org-dispatch-host reason))))
               (org-dispatch--drop-state id)))
             (org-dispatch--log "launch failed for %s: %s" (plist-get task :heading) reason))
           nil))))))

;;; Watching

(defun org-dispatch--park (state reason)
  "Hand STATE's task to Jon: LOOK, ASKED, and a Dispatcher entry giving REASON.
Not HOLD, which means the task waits on something outside."
  (if (org-dispatch--remote-writer-p)
      (org-dispatch--remote-call "park"
        (list :file (plist-get state :file) :id (plist-get state :id) :heading (plist-get state :heading) :reason reason))
    (org-dispatch--edit (plist-get state :file) (plist-get state :id)
                        (lambda ()
                          (org-todo "LOOK")
                          (org-dispatch--ask "Dispatcher" reason))))
  (org-dispatch--drop-state (plist-get state :id))
  (org-dispatch--record-run "end" state "parked" reason)
  (org-dispatch--notify (concat "LOOK · " (plist-get state :heading)) reason)
  (org-dispatch--log "parked %s for Jon: %s" (plist-get state :id) reason))

(defun org-dispatch--todo-state (state)
  "Current unique TODO keyword across live files and archives, else nil.
On non-writer hosts, reads authoritatively from bot to avoid sync lag."
  (when-let* ((id (plist-get state :id)))
    (if (org-dispatch--remote-writer-p)
        (plist-get (org-dispatch--remote-call "task-state" (list :id id)) :state)
      (plist-get (gethash id (org-dispatch--dependency-index
                              nil (lambda ()
                                    (goto-char (point-min))
                                    (or (let ((case-fold-search nil)) (search-forward id nil t))
                                        (let ((case-fold-search t)) (re-search-forward "^[ \t]*:ID\\+:" nil t))))))
                 :todo))))

(defun org-dispatch--uncertain-launch (state reason)
  "Reserve STATE's worktree before parking an uncertain review-loop startup."
  (org-dispatch--save-state (plist-put state :status "launch-uncertain"))
  (if (org-dispatch--remote-writer-p)
      (org-dispatch--remote-call "uncertain"
        (list :file (plist-get state :file) :id (plist-get state :id) :heading (plist-get state :heading) :reason reason))
    (org-dispatch--edit (plist-get state :file) (plist-get state :id)
      (lambda ()
        (unless (equal (org-dispatch-heading-state) "HOLD")
          (org-todo "HOLD")
          ;; HOLD stays, since recovery checks depend on it, but this is Jon's to inspect.
          (org-entry-put nil "ASKED" (org-dispatch--stamp))
          (org-dispatch--say "Dispatcher"
            (concat "Review-loop launch ownership is uncertain; directory/slot remain reserved and no relaunch or terminal input is allowed. Jon must inspect hc, this receipt and child processes before recovery. " reason))))))
  (org-dispatch--log-event "task-changed" state "--state" "HOLD" "--note" reason)
  (org-dispatch--notify (concat "HOLD · " (plist-get state :heading)) reason))

(defun org-dispatch--watch (state)
  (setq state (org-dispatch--resolve-session state))
  (let* ((id (plist-get state :id))
         ;; Only a running run or an uncertain launch reads its task's state;
         ;; a stopped receipt is never acted on, so it costs no lookup.
         (todo (and (member (plist-get state :status) '("running" "launch-uncertain"))
                    (org-dispatch--todo-state state)))
         ;; Only a terminal carrying this run's labels counts as its worker.
         (status (and (not (member (plist-get state :status) '("stopping" "stopped")))
                      (plist-get state :terminal) (org-dispatch--agent-status state)))
         (left-shell nil)
         (nudges (plist-get state :nudges)))
    ;; A shell where the agent was is no worker. It is given half a minute, since hc may be bringing the agent back in
    ;; it, and is left open when the task moves on: it may be Jon's.
    (when (equal (plist-get state :status) "running")
      (let ((since (or (plist-get state :shell-since) 0))
            (shell (and (equal status "unknown") (org-dispatch--became-shell-p state))))
        (cond ((and shell (> since 0))
               (when (>= (- (float-time) since) 30)
                 (setq status nil left-shell t)))
              ((or shell (> since 0))
               (setq state (plist-put state :shell-since (if shell (float-time) 0)))
               (org-dispatch--save-state state)))))
    ;; A running worker becoming blocked, or no longer blocked, is news for June's run-log subscriptions.
    (when (and status (equal todo "WORK") (equal (plist-get state :status) "running")
               (not (eq (equal status "blocked") (eq (plist-get state :blocked) 1))))
      (org-dispatch--log-event "status" state "--status" status)
      (setq state (plist-put state :blocked (if (equal status "blocked") 1 0)))
      (org-dispatch--save-state state))
    (cond
     ((equal (plist-get state :status) "launch-uncertain")
      ;; Recover a crash after reserving but before the Org HOLD save.
      (unless (equal todo "HOLD") (org-dispatch--uncertain-launch state "Recovered uncertain startup receipt.")))
     ((member (plist-get state :status) '("stopping" "stopped"))
      ;; Explicit stops never nudge, expire, or touch the worker's terminal.
      nil)
     ((equal (plist-get state :status) "finished")
      ;; Keep the slot while the finished run's agent is still busy.
      (unless (member status '("working" "blocked"))
        (org-dispatch--drop-state id)))
     ((not (equal (plist-get state :status) "running"))
      ;; A launch that died part way leaves a "starting" entry behind.
      (when (> (- (float-time) (plist-get state :started)) 600)
        (if (or (eq (plist-get state :review-loop) 1)
                ;; Older starting receipts may not carry the loop marker.
                (org-dispatch--edit (plist-get state :file) id
                  (lambda () (plist-get (org-dispatch--task) :review-loop))))
            (org-dispatch--uncertain-launch state "Startup did not publish a complete worker claim within ten minutes.")
          (org-dispatch--drop-state id))))
     ((null todo)
      ;; Missing/duplicate IDs include archive copy gaps. Keep the receipt and
      ;; slot for a later pass; absence is not permission to touch the worker.
      (org-dispatch--log "waiting for unique task record: %s" id))
     ((and (equal todo "AUTO") status)
      ;; Back at AUTO while this run's worker still runs: an older copy of the file won, as a Syncthing conflict
      ;; does (Jon, 2026-11-26: null launched twice when kit and cog wrote one file). Only the dispatcher sets AUTO
      ;; on a run it owns, and finish and retry mark the run finished first, so claim it again; dropping the run
      ;; here would let this pass launch a second worker beside the first.
      (org-dispatch--claim (list :file (plist-get state :file) :id id :agent (plist-get state :agent)
                                 :heading (plist-get state :heading))
                           (plist-get state :terminal) (org-dispatch--known-session state) (plist-get state :run) t)
      (org-dispatch--log "reclaimed %s: back at AUTO while its worker in %s is %s"
                         id (plist-get state :terminal) status))
     ((not (equal todo "WORK"))
      ;; A state change made elsewhere is not permission to interrupt the worker.
      (unless (org-dispatch--remote-writer-p)
        (ignore-errors (org-dispatch--edit (plist-get state :file) id #'org-dispatch--untag-live)))
      (org-dispatch--drop-state id)
      (org-dispatch--record-run "end" state
                                (if (member todo (org-dispatch-task-states "reportable")) (downcase todo) "stopped")
                                (format "state changed to %s" todo)))
     ((> (- (float-time) (plist-get state :started)) org-dispatch-time-limit)
      (ignore-errors (org-dispatch--hc "interrupt" (plist-get state :terminal)))
      (org-dispatch--park state (format "Interrupted after %d minutes without finishing."
                                        (/ org-dispatch-time-limit 60))))
     ((null status)
      (let ((why (format "%s is no longer running in its hc terminal %s"
                         (or (plist-get state :agent) "pi")
                         (plist-get state :terminal))))
        ;; A handoff closes the terminal it is told of.
        (unless (org-dispatch--handoff (if left-shell (plist-put (copy-sequence state) :terminal nil) state) why)
          (org-dispatch--park state (concat why ".")))))
     ((equal status "blocked")
      ;; herdr-notify's event consumer tells Jon; the dispatcher only waits.
      (org-dispatch--save-state (plist-put state :idle 0)))
     ;; A worker stopped on a provider error, such as an overloaded server, waits
     ;; like an idle one; the nudge asks it to try again.
     ((member status '("idle" "done" "error"))
      (let* ((idle (plist-get state :idle))
             (since (if (and idle (> idle 0)) idle (float-time))))
        (setq state (plist-put state :idle since))
        (cond
         ((< (- (float-time) since) org-dispatch-nudge-after)
          (org-dispatch--save-state state))
         ;; An agent that stopped because its account ran out continues on another.
         ((org-dispatch--out-of-quota state))
         ((>= nudges org-dispatch-max-nudges)
          (let ((why (format "still idle without a state change after %d nudge%s"
                             org-dispatch-max-nudges
                             (if (= org-dispatch-max-nudges 1) "" "s"))))
            (unless (org-dispatch--handoff state why)
              (org-dispatch--park state (concat (upcase-initials why) ".")))))
         (t
          (setq state (plist-put state :nudges (1+ nudges)))
          (setq state (plist-put state :idle 0))
          (org-dispatch--save-state state)
          (org-dispatch--prompt
           state (org-dispatch--render
                 "nudge" state `(("NUDGE" . ,(number-to-string (1+ nudges)))
                                 ("MAX" . ,(number-to-string org-dispatch-max-nudges)))))
          (org-dispatch--log "nudged %s (%d of %d)" id (1+ nudges) org-dispatch-max-nudges)))))
     ;; Working, or unknown: a worker without status is never nudged as idle.
     (t (org-dispatch--save-state (plist-put state :idle 0))))))

;;; Standing agent review

;; With REVIEW agent, Jon has delegated an independent review of every exact
;; commit the worker finishes at LOOK, with in-scope fixes returned to the same
;; worker: the loop in org-review.el, which June otherwise starts for him each
;; time. Each run starts a review for a development task that is settled at
;; LOOK, and advances one whose reviewer has recorded a verdict. Anything the
;; loop refuses, or a fixes round without a new commit, goes to Jon as LOOK with
;; ASKED and a Dispatcher entry; it never retries on its own.

(declare-function org-review--git "org-review" (dir &rest args))
(declare-function org-review--start "org-review" (spec))
(declare-function org-review--advance "org-review" (spec))

(defun org-dispatch--require-review ()
  "Load org-review.el from the edit directory beside this file."
  (unless (featurep 'org-review)
    (add-to-list 'load-path (expand-file-name "../edit" org-dispatch--directory))
    (require 'org-review)))

(defun org-dispatch--revision ()
  "The read revision org-edit and June use for the entry at point."
  (secure-hash 'sha256 (encode-coding-string
                        (replace-regexp-in-string "\n+\\'" "" (org-dispatch--subtree-text)) 'utf-8)))

(defun org-dispatch--loop ()
  "This development task's live review state, or nil: :phase, :round, :commit
and :review, from its properties (see org-review.el), or the JSON older loops
kept in DEV_REVIEW."
  (cond
   ((org-entry-get nil "REVIEW_PHASE")
    (list :phase (org-entry-get nil "REVIEW_PHASE")
          :round (string-to-number (or (org-entry-get nil "REVIEW_ROUND") "0"))
          :commit (org-entry-get nil "REVIEW_COMMIT")
          :review (org-entry-get nil "REVIEW_TASK")))
   ((org-entry-get nil "DEV_REVIEW")
    (ignore-errors (json-parse-string (org-entry-get nil "DEV_REVIEW") :object-type 'plist
                                      :array-type 'list :null-object nil :false-object :false)))))

(defun org-dispatch--review-spec (task commit)
  "The standing contract for TASK's first review of COMMIT."
  (let* (;; pi by default: Claude Code stops at its trust prompt in each new snapshot.
         (reviewer (or (org-entry-get nil "REVIEWER") "pi"))
         (checks (or (org-entry-get nil "REVIEW_CHECKS")
                     "Check the work against the task's Scope and Checklist: run the project's tests and checks, try the edge cases and failure paths it names or implies, and confirm the commit holds only this task's changes."))
         (human (seq-remove #'string-empty-p
                            (mapcar #'string-trim (split-string (or (org-entry-get nil "REVIEW_HUMAN") "") ";")))))
    (list :revision (org-dispatch--revision) :commit commit
          :authorization "Standing agent review: this task's REVIEW is agent, which Jon sets."
          :permissions (format "Reviewer: read-only apart from local test artifacts and its own review record. Developer, for fixes: %s, %s. A verdict grants no activation or deployment."
                               (if (plist-get task :branch)
                                   (format "commit and push to %s as the task allows" (plist-get task :branch))
                                 "commit and push as the task allows")
                               (if (plist-get task :deploy) "and deploy when the task calls for it" "and no deployment"))
          :checks checks :human human :agent reviewer)))

(defun org-dispatch--review-work (file)
  "What the standing reviews in FILE need on this host: (start . ID),
(advance . PARENT-ID) or (park PARENT-ID . REASON). Read-only."
  (let (work)
    (with-temp-buffer
      (insert-file-contents file)
      (setq buffer-file-name file)
      (org-mode)
      (org-map-entries
       (lambda ()
         (let ((id (org-entry-get nil "ID")) (parent (org-entry-get nil "REVIEW_PARENT")))
           (when (and id (equal (org-dispatch-heading-state) "LOOK")
                      (not (org-entry-get nil "ASKED"))
                      ;; Each host runs only its own loops: Org syncs everywhere,
                      ;; but the repository, snapshot and worker are on HOST.
                      (equal (org-entry-get nil "HOST") org-dispatch-host)
                      ;; A run still holding its slot is not settled yet.
                      (not (file-exists-p (org-dispatch--state-file id))))
             (if parent
                 (save-excursion
                   (let ((verdict (or (org-entry-get nil "REVIEW_VERDICT") (org-entry-get nil "REVIEW_RESULT"))))
                     (when-let* ((at (org-find-property "ID" parent)))
                       (goto-char at)
                       (let ((loop (org-dispatch--loop)))
                         (when (and (eq (org-dispatch--review-mode) 'agent)
                                    (equal (plist-get loop :phase) "review")
                                    (equal (plist-get loop :review) id))
                           (push (if verdict (cons 'advance parent)
                                   (cons 'park (cons parent "the reviewer finished without recording a verdict")))
                                 work))))))
               (let ((task (org-dispatch--task)))
                 (when (and (plist-get task :agent-review)
                            (equal (plist-get task :host) org-dispatch-host)
                            (not (plist-get task :repeat))
                            (member (plist-get (org-dispatch--loop) :phase) '(nil "fixes")))
                   (push (cons 'start id) work)))))))))
    (nreverse work)))

(defun org-dispatch--edit-or-revert (file id function)
  "Call FUNCTION at ID in FILE and save; on an error, save nothing."
  (org-dispatch--edit file id
                      (lambda ()
                        (condition-case err (funcall function)
                          (error (set-buffer-modified-p nil)
                                 (signal (car err) (cdr err)))))))

(defun org-dispatch--review-start (file id)
  (org-dispatch--edit-or-revert
   file id
   (lambda ()
     (let* ((task (org-dispatch--task))
            (dir (or (plist-get task :dir) (error "the task has no directory to review")))
            (commit (org-review--git dir "rev-parse" "HEAD"))
            (loop (org-dispatch--loop)))
       (when (and loop (equal commit (plist-get loop :commit)))
         (error "the fixes for round %d finished without a new commit" (plist-get loop :round)))
       (setq loop (org-review--start (org-dispatch--review-spec task commit)))
       (org-dispatch--log "started agent review round %d of %s at %s" (plist-get loop :round) id commit)))))

(defun org-dispatch--review-advance (file parent)
  (let ((loop (org-dispatch--edit-or-revert
               file parent
               (lambda ()
                 (org-review--advance (list :commit (plist-get (org-dispatch--loop) :commit)
                                            :revision (org-dispatch--revision)))))))
    (org-dispatch--log "agent review of %s: %s" parent (plist-get loop :phase))
    (org-dispatch--log-event "task-changed" (list :id parent) "--note" (format "agent review: %s" (plist-get loop :phase)))
    (pcase (plist-get loop :phase)
      ("accepted" (org-dispatch--notify (concat "DONE · " parent) "The agent review passed; no human checks remained."))
      ("human" (org-dispatch--notify (concat "LOOK · " parent) (concat "The agent review passed; Jon's checks remain: " (string-join (plist-get loop :human) "; "))))
      ("escalated" (org-dispatch--notify (concat "Question · " parent) "The agent review needs Jon's decision.")))))

(defun org-dispatch--review-park (file id reason)
  "Hand the development task ID to Jon, once, with REASON."
  (if (org-dispatch--remote-writer-p)
      (org-dispatch--remote-call "review-park" (list :file file :id id :reason reason))
    (org-dispatch--edit file id
                        (lambda ()
                          (unless (org-entry-get nil "ASKED")
                            (org-dispatch--ask "Dispatcher" (format "Agent review stopped: %s. Jon decides how to continue." reason))))))
  (org-dispatch--log-event "task-changed" (list :id id) "--note" (concat "agent review stopped: " reason))
  (org-dispatch--notify (concat "Question · " id) (concat "Agent review stopped: " reason))
  (org-dispatch--log "agent review of %s stopped: %s" id reason))

(defvar org-review-author)

(defun org-dispatch--agent-reviews (&optional agenda)
  "Start and advance standing agent reviews in AGENDA on this host."
  (let ((org-review-author "Dispatcher")
        (files (seq-filter (lambda (file)
                             (with-temp-buffer
                               (insert-file-contents file)
                               (re-search-forward "^\\*+ LOOK " nil t)))
                           (or agenda (org-dispatch--agenda-files)))))
    (dolist (file files)
      (dolist (item (org-dispatch--review-work file))
        (when (equal (car item) 'park)
          (org-dispatch--review-park file (cadr item) (cddr item)))
        (unless (equal (car item) 'park)
          (org-dispatch--require-review)
          (condition-case err
              (if (equal (car item) 'start)
                  (org-dispatch--review-start file (cdr item))
                (org-dispatch--review-advance file (cdr item)))
            (error (org-dispatch--review-park file (cdr item) (error-message-string err)))))))))

;;; Worker retirement

;; The dispatcher labels each worker org.dispatch=HOST with its task, run,
;; agent and session, and org.launch on a terminal it started itself. A finished
;; task's worker is retired, killed and removed, only in a terminal of the
;; dispatcher's own, `org-dispatch-retire-grace' after the later of its task's
;; CLOSED time and its coming to rest, when those labels, the task's Org session
;; link and an unchanged observation from the previous run all agree, after one
;; last read. June's own settle keeps the same rule (dueToSettle in src/board.ts). Input
;; reaching the terminal between that read and the kill is lost with the turn it
;; started. Saved history is never touched; the Org link reopens the session.

(defvar org-dispatch-retire-grace (* 15 60)
  "Seconds a worker stays after its task is DONE and it rests, for a follow-up.
The same as SETTLE_DONE_MS in src/board.ts, June's own settle.")

(defun org-dispatch--own-terminal-p (terminal)
  "Non-nil when the dispatcher started TERMINAL, with the agent as its program.
One it adopted, from a shell or a session Jon opened, is still Jon's."
  (let ((pid (alist-get 'pid terminal)))
    (and (org-dispatch--label terminal 'org.launch)
         (numberp pid) (equal pid (org-dispatch--get terminal 'foreground 'pid)))))

(defun org-dispatch--closed-time (stamp)
  "When the minute of a CLOSED STAMP ends, in epoch seconds.
Org drops the seconds, so the end is the earliest certain time. Nil without a
time of day or for a stamp that cannot be read."
  (when (and stamp (string-match-p "\\`\\[[0-9]\\{4\\}-[0-9]\\{2\\}-[0-9]\\{2\\} [^]\n]* [0-9]\\{1,2\\}:[0-9]\\{2\\}\\]\\'" stamp))
    (ignore-errors (+ 60 (org-dispatch--stamp-time stamp)))))

(defun org-dispatch--retirement-records (agenda &optional needles)
  "Read task identities and local session links across AGENDA and archives.
Include ID-less tasks as blockers. Nested task links can conservatively count
as shared; links never establish dispatcher ownership. With NEEDLES, parse
only files whose text contains one of those strings."
  (let (records)
    (dolist (file (org-dispatch--lookup-files agenda))
      (with-temp-buffer
        (insert-file-contents file)
        (when (or (null needles)
                  (seq-some (lambda (needle) (save-excursion (goto-char (point-min)) (search-forward needle nil t)))
                            needles))
          (setq buffer-file-name file)
          (org-mode)
          (let ((hash (secure-hash 'sha256 (current-buffer)))
                (conflict (file-expand-wildcards
                           (concat (file-name-sans-extension file) ".sync-conflict-*.org"))))
            (org-map-entries
             (lambda ()
               (when (or (org-entry-get nil "ID") (org-dispatch-heading-state))
                 (let ((text (org-dispatch--subtree-text)) (start 0) sessions)
                   (while (string-match
                           (concat "herdr:" (regexp-quote org-dispatch-host)
                                   "/\\(" (mapconcat #'regexp-quote org-dispatch-launchable "\\|")
                                   "\\):\\(" org-dispatch-session-re "\\)\\(?:@[^] \n]+\\)?\\]") text start)
                     (push (cons (match-string 1 text) (match-string 2 text)) sessions)
                     (setq start (match-end 0)))
                   (push (list :id (org-entry-get nil "ID") :file file :hash hash
                               :todo (org-dispatch-heading-state) :closed (org-entry-get nil "CLOSED") :repeat (and (org-get-repeat) t)
                               :review-loop (and (or (org-entry-get nil "DEV_REVIEW") (org-entry-get nil "REVIEW_PHASE")
                                                     (org-entry-get nil "REVIEW_PARENT")) t)
                               :conflict (and conflict t) :sessions (delete-dups sessions))
                         records)))))))))
    (nreverse records)))

(defun org-dispatch--worker-observation (terminal)
  "Identity and lifecycle fields of a worker TERMINAL that must not change."
  (list (alist-get 'address terminal) (alist-get 'state terminal)
        (org-dispatch--owner terminal) (org-dispatch--get terminal 'status 'state)
        (alist-get 'turn terminal) (alist-get 'status_ms terminal) (alist-get 'pid terminal)
        (org-dispatch--get terminal 'foreground 'pid)))

(defun org-dispatch--reopenable (session)
  "Non-nil when SESSION (AGENT . UUID) can be reopened from its Org link."
  (and (alist-get 'sessionLookup (alist-get 'dispatch (org-dispatch--harness (car session))))
       (org-dispatch--session-file (car session) (cdr session))))

(defun org-dispatch--retire-file ()
  (expand-file-name "retire.json" org-dispatch-state-dir))

(defun org-dispatch--retire-seen ()
  "Observations of eligible workers saved by the previous enabled run.
An unreadable file counts as none, which only restarts the wait."
  (let ((file (org-dispatch--retire-file)))
    (when (file-readable-p file)
      (ignore-errors
        (with-temp-buffer
          (insert-file-contents file)
          (append (json-parse-buffer :object-type 'alist :array-type 'list
                                     :null-object nil :false-object nil)
                  nil))))))

(defun org-dispatch--retire-save (rows)
  (make-directory org-dispatch-state-dir t)
  (let ((temp (make-temp-file (expand-file-name ".retire-" org-dispatch-state-dir))))
    (unwind-protect
        (progn
          (org-dispatch--write-json
           temp (vconcat (mapcar (lambda (row) (vconcat (mapcar (lambda (v) (if (listp v) (vconcat v) (or v :null)))
                                                              (plist-get row :observation))))
                                 rows)))
          (rename-file temp (org-dispatch--retire-file) t))
      (when (file-exists-p temp) (delete-file temp)))))

(defun org-dispatch--normal-observation (observation)
  "OBSERVATION as it reads back from retire.json, for comparison."
  (mapcar (lambda (v) (if (vectorp v) (append v nil) v)) observation))

(defun org-dispatch--workers ()
  "This host's dispatcher workers, live, with full records."
  (let ((rows (org-dispatch--get (org-dispatch--hc "ls" "--label" (concat "org.dispatch=" org-dispatch-host))
                                 'terminals)))
    (unless (vectorp rows) (error "hc did not return a terminal list"))
    ;; Copies, so each observation is a snapshot of the moment it was read.
    (delq nil (mapcar (lambda (row) (copy-tree (org-dispatch--terminal (alist-get 'address row)) t)) rows))))

(defun org-dispatch--reconcile-panes (agenda &optional seen)
  "Classify live dispatcher workers for retirement without changing anything.
Each row is :eligible when every check passes on this run, and :stable when
SEEN, the previous run's observations, holds the same observation."
  (let* ((workers (org-dispatch--workers))
         (needles (delete-dups (delq nil (mapcan (lambda (terminal)
                                                   (list (org-dispatch--label terminal 'org.task)
                                                         (org-dispatch--label terminal 'org.session)))
                                                 workers))))
         (records (and needles (org-dispatch--retirement-records agenda needles)))
         (states (org-dispatch--states))
         (again (org-dispatch--workers))
         (changed (and needles (not (equal records (org-dispatch--retirement-records agenda needles)))))
         (seen (mapcar #'org-dispatch--normal-observation seen))
         rows)
    (dolist (terminal workers)
      (pcase-let* ((address (alist-get 'address terminal))
                   (`(,task-id ,run ,agent ,uuid) (org-dispatch--owner terminal))
                   (session (and agent uuid (cons agent uuid)))
                   (tasks (and task-id (seq-filter (lambda (record) (equal task-id (plist-get record :id))) records)))
                   (task (car tasks))
                   (status (org-dispatch--status terminal))
                   (closed (org-dispatch--closed-time (plist-get task :closed)))
                   (rested (alist-get 'status_ms terminal))
                   (observation (org-dispatch--normal-observation (org-dispatch--worker-observation terminal)))
                   (reasons nil))
        (unless (and task-id run session) (push "missing dispatcher identity labels" reasons))
        (unless (org-dispatch--own-terminal-p terminal) (push "terminal was not started by the dispatcher" reasons))
        (when (and task-id run session)
          (unless tasks (push "no task with this worker's ID" reasons))
          (when (cdr tasks) (push "duplicate task ID" reasons))
          (when task
            (unless (member session (plist-get task :sessions)) (push "task does not link this session" reasons))
            (cond ((not (equal (plist-get task :todo) "DONE"))
                   (push (concat "task is " (or (plist-get task :todo) "without TODO state")) reasons))
                  ((not (and closed (numberp rested))) (push "no exact time for DONE or for coming to rest" reasons))
                  ((< (- (float-time) (max closed (/ rested 1000.0))) org-dispatch-retire-grace)
                   (push "DONE or at rest too recently" reasons)))
            (when (plist-get task :repeat) (push "repeating task has future runs" reasons))
            (when (plist-get task :review-loop) (push "linked review workflow needs coordinator" reasons))
            (when (plist-get task :conflict) (push "task file has a Syncthing conflict copy" reasons)))
          (when (seq-find (lambda (record) (and (not (equal (plist-get record :id) task-id))
                                                (member session (plist-get record :sessions))))
                          records)
            (push "session shared by another task record" reasons))
          (unless (org-dispatch--reopenable session)
            (push "saved session cannot be reopened from its link" reasons)))
        (unless (member status '("idle" "done"))
          (push (concat "agent is " (or status "gone")) reasons))
        (when (and uuid (> (seq-count (lambda (other) (equal (org-dispatch--label other 'org.session) uuid)) workers) 1))
          (push "session appears in multiple live terminals" reasons))
        (when (seq-find (lambda (state) (and (member (plist-get state :status) '("starting" "running" "stopping" "stopped"))
                                             (or (equal (plist-get state :terminal) address)
                                                 (and uuid (equal (plist-get state :session) uuid)))))
                        states)
          (push "terminal belongs to an active dispatcher run" reasons))
        (when changed (push "Org records changed during inventory" reasons))
        (unless (equal observation
                       (org-dispatch--normal-observation
                        (org-dispatch--worker-observation
                         (seq-find (lambda (other) (equal (alist-get 'address other) address)) again))))
          (push "worker identity or lifecycle changed during inventory" reasons))
        (let ((eligible (null reasons))
              (stable (and (member observation seen) t)))
          (when (and eligible (not stable))
            (push "not yet seen unchanged by a previous run" reasons))
          (push (list :terminal address :agent agent :session uuid :run run :status status
                      :eligible eligible :stable stable :close (and eligible stable)
                      :tasks (vconcat (mapcar (lambda (task)
                                               (list :id (plist-get task :id) :file (plist-get task :file)
                                                     :todo (plist-get task :todo))) tasks))
                      :skip (vconcat (delete-dups (nreverse reasons)))
                      :observation observation)
                rows))))
    (nreverse rows)))

(defun org-dispatch--retire-panes (agenda)
  "Kill and remove workers eligible and unchanged since the previous run.
Run only under the dispatcher lock, which June's Org commands share. Save this
run's eligible observations for the next one. Return the retired rows."
  (let* ((rows (org-dispatch--reconcile-panes agenda (org-dispatch--retire-seen)))
         (eligible (seq-filter (lambda (row) (plist-get row :eligible)) rows))
         closed)
    ;; Save first: a crash below must not let a later run skip the second look.
    (org-dispatch--retire-save (seq-remove (lambda (row) (plist-get row :close)) eligible))
    (dolist (row eligible)
      (when (plist-get row :close)
        (condition-case err
            (let* ((address (plist-get row :terminal))
                   (now (org-dispatch--terminal address)))
              (if (not (equal (org-dispatch--normal-observation (org-dispatch--worker-observation now))
                              (plist-get row :observation)))
                  (org-dispatch--log "kept worker %s: changed at the final check" address)
                (org-dispatch--hc "kill" address)
                (ignore-errors (org-dispatch--hc "rm" address))
                (push row closed)
                (org-dispatch--log "retired worker %s for DONE task %s; reopen with herdr-link attach herdr:%s/%s:%s"
                                   address (plist-get (aref (plist-get row :tasks) 0) :id)
                                   org-dispatch-host (plist-get row :agent) (plist-get row :session))))
          (error (org-dispatch--log "kept worker %s: %s" (plist-get row :terminal)
                                    (error-message-string err))))))
    (nreverse closed)))

(defun org-dispatch--retire-enabled ()
  "Non-nil when June's config sets dispatch.retire to true."
  (eq (org-dispatch--default "retire" nil) t))

(defun org-dispatch-reconcile ()
  "Print the retirement inventory, using saved observations. Change nothing."
  (unless (equal command-line-args-left '("--dry-run"))
    (error "only reconcile --dry-run is supported; enabled runs retire workers"))
  (setq command-line-args-left nil)
  (let ((agenda (let ((standard-output #'external-debugging-output))
                  (org-dispatch--agenda-files t))))
    (princ (org-dispatch--json
            (vconcat (mapcar (lambda (row)
                               (let ((row (org-plist-delete (copy-sequence row) :observation)))
                                 (dolist (key '(:eligible :stable :close))
                                   (setq row (plist-put row key (if (plist-get row key) t :false))))
                                 (dolist (key '(:terminal :agent :session :run :status))
                                   (setq row (plist-put row key (or (plist-get row key) :null))))
                                 (plist-put row :tasks
                                            (vconcat (mapcar (lambda (task)
                                                               (plist-put (copy-sequence task) :id
                                                                          (or (plist-get task :id) :null)))
                                                             (plist-get row :tasks))))))
                             (org-dispatch--reconcile-panes agenda (org-dispatch--retire-seen))))))
    (princ "\n")))

;;; Entry points

(defun org-dispatch--pending-file ()
  (expand-file-name "pending.json" org-dispatch-state-dir))

(defun org-dispatch--worktree (dir)
  "Git worktree root for DIR, or DIR itself outside Git."
  (or (and dir (file-directory-p dir)
           (with-temp-buffer
             (when (eq 0 (call-process "git" nil '(t nil) nil "-C" dir "rev-parse" "--show-toplevel"))
               (string-trim (buffer-string))))) dir))

(defun org-dispatch--same-dir-p (a b)
  "Whether A and B share a worktree or a non-Git directory, including aliases."
  (let ((a (org-dispatch--worktree a)) (b (org-dispatch--worktree b)))
    (or (equal a b) (and a b (file-equal-p a b)))))

(defun org-dispatch--eligible (tasks states &optional dry-run)
  "TASKS this host may launch now, respecting STATES already running.
A task launches only after its text stays unchanged for
`org-dispatch-settle' seconds, so a heading still being typed waits.
June writes a whole heading at once and marks it with JUNE_REQUEST,
so hers launch without settling.
DRY-RUN marks waiting tasks with :waiting instead of recording progress."
  (let* ((now (float-time))
         (file (org-dispatch--pending-file))
         (old (if (file-exists-p file)
                  ;; Unreadable, as a full disk leaves it: every task settles again.
                  (condition-case nil
                      (with-temp-buffer (insert-file-contents file) (json-parse-buffer))
                    (json-error (make-hash-table :test 'equal)))
                (make-hash-table :test 'equal)))
         (new (make-hash-table :test 'equal))
         (running (seq-filter (lambda (s) (member (plist-get s :status) '("running" "starting" "stopping" "launch-uncertain")))
                              states))
         (index (when (seq-some (lambda (task) (plist-get task :depends)) tasks)
                  (org-dispatch--dependency-index)))
         eligible reports taken)
    (dolist (task tasks)
      (let* ((key (or (plist-get task :id)
                      (concat (plist-get task :file) "::" (plist-get task :heading))))
             (seen (gethash key old))
             (same (and seen (equal (gethash "hash" seen) (plist-get task :hash))))
             (entry (if same seen
                      (let ((entry (make-hash-table :test 'equal)))
                        (puthash "hash" (plist-get task :hash) entry)
                        (puthash "seen" now entry)
                        (when seen (puthash "dependency" (gethash "dependency" seen) entry))
                        entry))))
        (cond
         ((plist-get task :problem)
          (unless same
            (org-dispatch--log "skipped %s: %s" (plist-get task :heading) (plist-get task :problem)))
          (puthash key entry new))
         ((not (equal (plist-get task :host) org-dispatch-host)))
         ((and (plist-get task :agent) (not (member (plist-get task :agent) org-dispatch-launchable)))
          (unless same
            (org-dispatch--log "skipped %s: AGENT %s cannot be launched yet"
                               (plist-get task :heading) (plist-get task :agent)))
          (puthash key entry new))
         ;; Record text before checking SCHEDULED, so a task written ahead of
         ;; time starts on schedule instead of settling then.
         ((progn (puthash key entry new) nil))
         ((let* ((dependency (org-dispatch--dependencies task index))
                 (kind (plist-get dependency :kind))
                 (reason (plist-get dependency :reason))
                 (notice (gethash "dependency" entry)))
            (if (eq kind 'ready)
                (progn (remhash "dependency" entry) nil)
              (when dry-run
                (push (plist-put (copy-sequence task) :dependency
                                 (format "%s on %s" kind reason)) reports))
              (when (and (not dry-run) (eq kind 'blocked) (not (equal notice reason)))
                (org-dispatch--notify (concat "Blocked · " (plist-get task :heading)) reason)
                (org-dispatch--log "blocked %s: %s" (plist-get task :heading) reason))
              (if (eq kind 'blocked) (puthash "dependency" reason entry)
                (remhash "dependency" entry))
              t)))
         ((and (plist-get task :scheduled) (time-less-p now (plist-get task :scheduled))))
         ((seq-find (lambda (s) (equal (plist-get s :id) (plist-get task :id))) running))
         ((and (not (plist-get task :june))
               (< (- now (gethash "seen" entry))
                  (or org-dispatch-settle (org-dispatch--default "settle" 120))))
          (when dry-run (push (plist-put task :waiting t) eligible)))
         ((let ((holder (and (not (plist-get task :share-dir))
                             (seq-find (lambda (s) (and (not (plist-get s :share-dir))
                                                        (org-dispatch--same-dir-p (plist-get s :dir) (plist-get task :dir))))
                                       (append running eligible)))))
            (if (not holder) (progn (remhash "directory" entry) nil)
              (let ((reason (format "%s is in use by %s"
                                    (abbreviate-file-name (org-dispatch--worktree (plist-get task :dir)))
                                    (plist-get holder :heading))))
                (when dry-run
                  (push (plist-put (copy-sequence task) :dependency (concat "waiting: " reason)) reports))
                (unless (or dry-run (equal (gethash "directory" entry) reason))
                  (org-dispatch--log "waiting %s: %s" (plist-get task :heading) reason))
                (puthash "directory" reason entry)
                t))))
         ((>= (+ (length running) (length eligible)) org-dispatch-max-agents))
         ;; Last, so June is asked only for a task that would launch now.
         (t (let ((chosen (org-dispatch--choose task taken)))
              (if (plist-get chosen :wait)
                  (let ((reason (plist-get chosen :wait)))
                    (when dry-run
                      (push (plist-put (copy-sequence task) :dependency (concat "no agent: " reason)) reports))
                    (unless (or dry-run (equal (gethash "roster" entry) reason))
                      (org-dispatch--log "waiting %s: %s" (plist-get task :heading) reason))
                    (puthash "roster" reason entry))
                (remhash "roster" entry)
                (let ((slug (alist-get 'slug (plist-get chosen :card))))
                  (when slug (push slug taken)))
                (push chosen eligible)))))))
    (unless dry-run
      (make-directory org-dispatch-state-dir t)
      ;; Whole or not at all: a kill during the write must not leave half a file.
      (let ((temp (concat file ".tmp")))
        (org-dispatch--write-json temp new)
        (rename-file temp file t)))
    (append (nreverse eligible) (nreverse reports))))

(defvar org-dispatch-lock-wait 5
  "Seconds a run waits for the dispatcher lock before skipping a pass.
June's board edits hold it for milliseconds; another run holds it
for its whole pass.")

(defun org-dispatch--with-lock (function)
  "Call FUNCTION holding the dispatcher lock that org-edit shares.
Skip it and return nil when the lock stays taken for
`org-dispatch-lock-wait' seconds. A separate flock process holds it,
closing its descriptor before its command, so nothing this run starts
inherits the lock, and the lock goes when that process or Emacs ends."
  (let* ((file (expand-file-name "org-dispatch.lock" (or (getenv "XDG_RUNTIME_DIR") "/tmp")))
         (output "")
         (holder (make-process
                  :name "org-dispatch-lock" :noquery t :connection-type 'pipe
                  :command (list "flock" "--close" "-w" (number-to-string org-dispatch-lock-wait) "-E" "75" file
                                 "sh" "-c" "echo held; exec cat >/dev/null")
                  :filter (lambda (_process text) (setq output (concat output text))))))
    (while (and (process-live-p holder) (not (string-search "held" output)))
      (accept-process-output holder 0.1))
    (if (not (string-search "held" output))
        (progn (when (process-live-p holder) (delete-process holder)) nil)
      (unwind-protect (funcall function)
        (org-dispatch--release-lock holder)))))

(defun org-dispatch--release-lock (holder)
  "Let the lock go: end HOLDER, the flock holding it, and wait until it has.
Killing it returned before it died, so on a busy machine the next edit, which
may not wait, found the lock still held.  Closing its input ends it in turn
\(cat, sh, then flock), and the lock is free once it is gone."
  (when (process-live-p holder)
    (ignore-errors (process-send-eof holder))
    (let ((deadline (+ (float-time) 5)))
      (while (and (process-live-p holder) (< (float-time) deadline))
        (accept-process-output holder 0.05)))
    (when (process-live-p holder)
      (delete-process holder)
      (let ((deadline (+ (float-time) 2)))
        (while (and (process-live-p holder) (< (float-time) deadline))
          (accept-process-output nil 0.05))))))

(defun org-dispatch-run ()
  "One dispatcher pass.
Listing Jon's agenda files loads his Emacs config in a second Emacs,
a second or more, and reads no task, so it happens before the lock;
everything that reads or writes tasks happens under it."
  (let ((org-dispatch--memoize t) (org-dispatch--agenda-memo nil)
        (org-dispatch--entries-memo (make-hash-table :test 'equal)))
    (org-dispatch--agenda-files)
    (org-dispatch--with-lock #'org-dispatch--run-locked)))

(defun org-dispatch--run-locked ()
  "The pass under the dispatcher lock.
Watch running tasks, retire finished workers, advance agent reviews,
then launch."
  (dolist (state (org-dispatch--states))
    (condition-case err
        (org-dispatch--watch state)
      (error (org-dispatch--log "watch failed for %s: %s"
                                (plist-get state :id) (error-message-string err)))))
  ;; Before launching, so a task resumed in this run starts in a terminal it owns.
  (when (org-dispatch--retire-enabled)
    (condition-case err
        (org-dispatch--retire-panes (org-dispatch--agenda-files))
      (error (org-dispatch--log "worker retirement failed: %s" (error-message-string err)))))
  ;; Before launching, so a review it queues or fixes it returns start in this run.
  (condition-case err
      (org-dispatch--agent-reviews)
    (error (org-dispatch--log "agent reviews failed: %s" (error-message-string err))))
  (dolist (task (org-dispatch--eligible (org-dispatch--tasks) (org-dispatch--states)))
    (condition-case err
        (org-dispatch--launch task)
      (error (org-dispatch--launch-failed task err)))))

(defun org-dispatch--launch-failed (task err)
  "Hold TASK, whose launch raised ERR, so the rest of the pass still launches.
The task goes to Jon at LOOK with the reason in its LOGBOOK. An hc failure
is only logged and retried next pass, since hc itself may be down and would
hold every task. Any saved run state stays, as it may name a terminal
already started."
  (let ((reason (org-dispatch--reason err))
        (heading (plist-get task :heading)))
    (org-dispatch--log "launch failed for %s: %s" heading reason)
    (unless (eq (car err) 'org-dispatch-hc)
        (condition-case err
            (progn
              (let ((msg (format "Could not launch on %s: %s. Other tasks still launched. Fix the cause, then set this task to AUTO again."
                                 org-dispatch-host reason)))
                (if (org-dispatch--remote-writer-p)
                    (org-dispatch--remote-call "park"
                      (list :file (plist-get task :file) :id (plist-get task :id) :heading heading :reason msg))
                  (org-dispatch--edit (plist-get task :file) (plist-get task :id)
                                      (lambda ()
                                        (org-todo "LOOK")
                                        (org-dispatch--ask "Dispatcher" msg))
                                      heading)))
              (org-dispatch--log-event "task-changed" task "--state" "LOOK" "--note" reason)
              (org-dispatch--notify (concat "LOOK · " heading) reason))
          (error (org-dispatch--log "could not hold %s: %s" heading (org-dispatch--reason err)))))))

(defun org-dispatch-scan ()
  (dolist (task (org-dispatch--eligible (org-dispatch--tasks) (org-dispatch--states) t))
    (princ (format "%s\t%s\t%s\n" (plist-get task :heading)
                   (abbreviate-file-name (plist-get task :dir))
                   (cond ((plist-get task :dependency))
                         ((plist-get task :waiting) "settling")
                         ((plist-get task :session) "resume")
                         (t "new"))))))

(defun org-dispatch-finish ()
  "Finish a task: ID STATE [NOTE] [--report LINE] from the command line.
--headline is the old name of --report.
STATE is LOOK, DONE, HOLD (waiting on something outside, NOTE says what), or
ASK (a question for Jon in NOTE, recorded in its LOGBOOK with the task at
LOOK)."
  (let* ((id (pop command-line-args-left))
         (todo (upcase (or (pop command-line-args-left) "")))
         (flag (or (member "--report" command-line-args-left) (member "--headline" command-line-args-left)))
         (headline (when flag
                     (unless (= (length flag) 2)
                       (error "--report needs one non-empty line after the note"))
                     (org-dispatch--validate-headline (cadr flag))))
         (note (string-trim (string-join
                             (if flag (butlast command-line-args-left 2) command-line-args-left) " ")))
         (file (unless (org-dispatch--remote-writer-p)
                 (or (org-dispatch--find id) (error "no heading with ID %s" id))))
         (state-file (org-dispatch--state-file id))
         (state (and (file-exists-p state-file)
                     (with-temp-buffer
                       (insert-file-contents state-file)
                       (json-parse-buffer :object-type 'plist :null-object nil :false-object nil))))
         result)
    (setq command-line-args-left nil)
    (unless (or (equal todo "ASK") (member todo (org-dispatch-task-states "reportable")))
      (error "STATE must be LOOK, ASK, HOLD, or DONE"))
    (when (and (equal todo "ASK") (string-empty-p note))
      (error "ASK needs the question for Jon"))
    (when (and (equal todo "HOLD") (string-empty-p note))
      (error "HOLD needs what the task waits for"))
    ;; The worker is still here to say which session it is; after this its run is over.
    (when state (setq state (org-dispatch--resolve-session state)))
    (if (org-dispatch--remote-writer-p)
        (progn
          (when state (org-dispatch--check-local-caller state))
          (let* ((remote-res (org-dispatch--remote-call
                              "finish"
                              (append
                               (list :id id :todo todo :note note :workerName (org-dispatch--state-worker-name state))
                               (when headline (list :report headline)))))
                 (remote-result (plist-get remote-res :result)))
            (setq result remote-result)
            (when (and (not (plist-get state :heading)) (plist-get remote-res :heading))
              (setq state (plist-put (copy-sequence state) :heading (plist-get remote-res :heading))))))
      (setq result
            (org-dispatch--edit
             file id
             (lambda ()
               (org-dispatch--check-stopped-task t)
               (let ((task (org-dispatch--task))
                     (ask (equal todo "ASK")))
                 (when (and (equal todo "DONE")
                            (or (plist-get task :review) (org-dispatch--in-loop-p)
                                (org-entry-get nil "REVIEW_PARENT")))
                   (setq todo "LOOK"))
                 (when ask (setq todo "LOOK"))
                 ;; The note is the worker's word in LOGBOOK; a repeat's run is its state entry there.
                 (cond
                  (ask nil)
                  ((and (equal todo "DONE") (plist-get task :repeat))
                   ;; What was said in this run goes with it to the run log.
                   (org-dispatch--trim-words t)
                   (org-dispatch--log-run id "DONE" (plist-get task :todo) note))
                  ((not (string-empty-p note))
                   (org-dispatch--say (org-dispatch--state-worker-name state) note)))
                 (org-dispatch--todo todo headline)
                 ;; A plain LOOK is ready for review; only a question asks Jon.
                 (org-entry-delete nil "ASKED")
                 (when ask (org-dispatch--ask (org-dispatch--state-worker-name state) note))
                 (if ask "LOOK (asked)" (org-dispatch-heading-state)))))))
    (when state
      (org-dispatch--save-state (plist-put state :status "finished"))
      (org-dispatch--record-run "end" state
                                (if (equal result "LOOK (asked)") "ask" (downcase todo))
                                (or headline note)))
    (org-dispatch--notify (format "%s · %s" (if (equal result "LOOK (asked)") "Question" todo) (or (plist-get state :heading) id))
                          (if (string-empty-p note) "Finished." note)
                          (and (plist-get state :terminal)
                               (format "herdr:%s/%s:%s@%s" org-dispatch-host (plist-get state :agent)
                                       (plist-get state :session) (plist-get state :terminal))))
    (princ (format "%s is now %s\n" id result))
    (setq result (car (split-string result)))
    (when (equal result "AUTO")
      (princ "The repeat was logged and the next run is scheduled.\n"))))

;; Only Jon sets AUTO. His RETRY property lets a run hand the task back to a
;; later date, a set number of times, when it waits on something it cannot change.
(defun org-dispatch-retry ()
  "Reschedule a running task: ID WHEN NOTE from the command line."
  (let* ((id (pop command-line-args-left))
         (when-text (string-trim (or (pop command-line-args-left) "")))
         (note (string-trim (string-join command-line-args-left " ")))
         (file (unless (org-dispatch--remote-writer-p)
                 (or (org-dispatch--find id) (error "no heading with ID %s" id))))
         (state-file (org-dispatch--state-file id))
         (state (and (file-exists-p state-file)
                     (with-temp-buffer
                       (insert-file-contents state-file)
                       (json-parse-buffer :object-type 'plist :null-object nil :false-object nil))))
         (time (if (string-empty-p when-text)
                   (error "WHEN is missing, such as +1d 06:00")
                 (org-read-date nil t when-text)))
         ;; Batch org-read-date never sets this; without a time, use the date.
         (org-time-was-given (string-match-p "[0-9]:[0-5][0-9]\\|\\b[0-9]\\{1,2\\}[ap]m\\b" when-text))
         (time (if org-time-was-given time (org-read-date nil t (format-time-string "%F" time))))
         (stamp (format-time-string (if org-time-was-given "%F %a %H:%M" "%F %a") time))
         (time (org-dispatch--stamp-time (concat "<" stamp ">")))
         left)
    (setq command-line-args-left nil)
    (when (string-empty-p note)
      (error "retry needs a note saying what the task waits for"))
    (when (time-less-p time (time-add nil org-dispatch-retry-min))
      (error "<%s> is less than %d minutes away" stamp (/ org-dispatch-retry-min 60)))
    (if (org-dispatch--remote-writer-p)
        (progn
          (when state (org-dispatch--check-local-caller state))
          (let ((remote-res (org-dispatch--remote-call "retry" (list :id id :when when-text :note note))))
            (setq left (plist-get remote-res :left)
                  stamp (or (plist-get remote-res :stamp) stamp))))
      (org-dispatch--edit
       file id
       (lambda ()
         (org-dispatch--check-stopped-task t)
         (let ((task (org-dispatch--task)))
           (unless (equal (plist-get task :todo) "WORK")
             (error "only a running task can retry; this one is %s" (plist-get task :todo)))
           (when (plist-get task :repeat)
             (error "a repeating task recurs on its own; finish it with DONE"))
           (when (< (plist-get task :retry) 1)
             (error "Jon allowed no more retries; finish with ASK or HOLD instead"))
           (setq left (1- (plist-get task :retry)))
           (org-entry-put nil "RETRY" (number-to-string left))
           ;; A string keeps the time; a time value loses it when nothing was scheduled.
           (org-entry-put nil "SCHEDULED" (format "<%s>" stamp))
           (org-dispatch--log-run id "AUTO" "WORK" (format "Retry <%s>: %s" stamp note))
           (org-todo "AUTO")))))
    (when state
      (org-dispatch--save-state (plist-put state :status "finished"))
      (org-dispatch--record-run "end" state "retry" note))
    (org-dispatch--log "retry %s at <%s>, %d left: %s" id stamp left note)
    (princ (format "%s is now AUTO, scheduled for <%s> with %d retr%s left\n"
                   id stamp left (if (= left 1) "y" "ies")))))

(provide 'org-dispatch)
;;; org-dispatch.el ends here

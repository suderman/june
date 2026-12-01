;;; org-author.el --- Creation commands shared by org-edit and June  -*- lexical-binding: t; -*-

;; Loaded by org-edit. All entry points run with the dispatcher lock held.

(defun org-author--json (spec)
  (json-parse-string spec :object-type 'alist :array-type 'list :null-object nil))

(defun org-author--print (result)
  (princ (concat (org-dispatch--json result) "\n")))

(defun org-author--settings ()
  (org-dispatch--config-object "org" (org-dispatch--config)))

(defun org-author--root (settings)
  (file-name-as-directory
   (file-truename (or (and settings (gethash "root" settings)) (org-dispatch--org-root)))))

(defun org-author--target (file settings root)
  "Resolve authoring FILE against the dispatcher's agenda cache."
  (let* ((cache (expand-file-name (or (and settings (gethash "agendaFiles" settings))
                                     (expand-file-name "agenda-files" org-dispatch-state-dir))))
         (path (org-dispatch--plan-target file
                                         (split-string (org-dispatch--file-text cache) "\n" t)
                                         root)))
    (let ((org-directory root))
      (when (org-edit--protected-p path)
        (error "%s is rebuilt by another program" path)))
    path))

(defun org-author--file (command change)
  "Run CHANGE on a private copy of one agenda file, then publish it once.
Capture the result before publishing. A refusal from Org leaves the file alone."
  (pcase-let* ((`(,file ,json) (org-edit--args 2 (concat command " FILE JSON")))
               (settings (org-author--settings))
               (root (org-author--root settings))
               (path (org-author--target file settings root))
               (spec (org-author--json json))
               (before (org-dispatch--file-text path))
               (result (with-temp-buffer
                         (insert before)
                         (delay-mode-hooks (org-mode))
                         (let* ((result (funcall change spec path root))
                                (after (buffer-string)))
                           (unless (equal after before)
                             (org-dispatch--publish-text path after before))
                           result))))
    (org-author--print result)))

(defun org-author--request (spec)
  (org-dispatch--plan-line (alist-get 'request spec) "request"))

(defun org-author--fingerprint (spec)
  "Hash the request before applying defaults, relative dates or Org changes."
  (secure-hash 'sha256
               (prin1-to-string
                (sort (copy-sequence spec)
                      (lambda (a b) (string-lessp (symbol-name (car a)) (symbol-name (car b))))))))

(defun org-author--check-replay (property fingerprint)
  "Refuse a different request, or an old receipt without a fingerprint."
  (let ((saved (org-entry-get nil property)))
    (unless (equal saved fingerprint)
      (if (equal saved "yes")
          (error "cannot verify request key against an older receipt without its original content")
        (error "request key reused with different content")))))

(defun org-author--title (spec)
  (let ((title (alist-get 'title spec)))
    (unless (equal title (org-dispatch--plan-title title))
      (error "The title is one line without surrounding spaces"))
    title))

(defun org-author--queue-result (id written)
  `((id . ,id) (written . ,written)
    (heading . ,(buffer-substring-no-properties (+ (point) 2) (line-end-position)))
    ,@(when-let* ((scheduled (org-entry-get nil "SCHEDULED")))
        `((scheduled . ,scheduled)))))

(defun org-author--queue-agent (spec)
  (or (alist-get 'agent spec) (alist-get 'defaultAgent spec)
      (org-dispatch--default "agent" "pi")))

(defun org-author--queue-agents (spec)
  (or (alist-get 'agents spec) (alist-get 'ownerAgents spec)))

(defun org-edit-queue-task ()
  "Queue an AUTO heading once per request and file, with its initial start."
  (org-author--file
   "queue-task"
   (lambda (spec path root)
     (let* ((request (org-author--request spec))
            ;; Keep the old JUNE_REQUEST field for dispatch. The ID still finds
            ;; this creation after a later resume replaces JUNE_REQUEST.
            (id (org-dispatch--plan-id (file-relative-name path root)
                                      (concat "queue:" request)))
            ;; Defaults and current roster ownership resolve the first write.
            ;; Their later changes do not change an otherwise identical request.
            (fingerprint (org-author--fingerprint
                          (assq-delete-all 'ownerAgents
                                           (assq-delete-all 'defaultAgent (copy-sequence spec)))))
            (owned (org-find-property "ID" id))
            (existing (or owned (org-find-property "JUNE_REQUEST" request))))
       (if existing
           (progn
             (goto-char existing)
             ;; Without the fingerprint saved at queue time, nothing records the
             ;; original request: later Org edits can make the task look like
             ;; another request. Refuse before any write, and do not queue anew.
             (unless (org-entry-get nil "JUNE_QUEUE_HASH")
               (error "cannot verify request key: task %s has no request fingerprint (an older queue or a resume), so its original request is unknown; nothing was written. Read that task instead of queueing it again"
                      (org-entry-get nil "ID")))
             (unless owned (error "request key belongs to a different Org operation"))
             (org-author--check-replay "JUNE_QUEUE_HASH" fingerprint)
             (org-author--queue-result (org-entry-get nil "ID") :false))
         (let* ((title (org-author--title spec))
                (body (string-trim (or (alist-get 'body spec) "")))
                (host (alist-get 'host spec))
                (agent (org-author--queue-agent spec))
                (agents (org-author--queue-agents spec))
                (dir (alist-get 'dir spec))
                (review (alist-get 'review spec t))
                (share (alist-get 'shareDir spec))
                (when (alist-get 'scheduled spec))
                (stamp (and when (org-edit--stamp (org-dispatch--plan-line when "scheduled"))))
                (case-fold-search nil))
           (unless (member host org-dispatch-hosts) (error "Unknown host %s" host))
           (if agents
               (unless (and (listp agents)
                            (seq-every-p (lambda (name)
                                           (and (stringp name) (string-match-p "\\`[a-z0-9-]+\\'" name)))
                                         agents))
                 (error "agents must be a list of roster agent or harness names"))
             (unless (and (member agent org-dispatch-agents) (member agent org-dispatch-launchable))
               (error "Unknown agent %s" agent)))
           (unless (or (memq review '(t :false)) (equal review "agent"))
             (error "review must be a boolean or \"agent\""))
           (unless (memq share '(nil t :false)) (error "shareDir must be a boolean"))
           (when dir
             (org-dispatch--plan-line dir "dir")
             (unless (and (or (file-name-absolute-p dir) (string-prefix-p "~/" dir))
                          (file-directory-p (expand-file-name dir)))
               (error "dir is not an existing absolute or ~/ directory")))
           (when (string-match-p "^\\*[ \t]\\|^[ \t]*:\\(?:PROPERTIES\\|END\\):" body)
             (error "The body must not contain a first-level heading or property drawer"))
           (when stamp
             (unless (string-match-p "\\`<[0-9-]+ [[:alpha:]]\\{2,3\\}\\(?: [0-9][0-9]:[0-9][0-9]\\)?>\\'" stamp)
               (error "scheduled is a date and optional start time, without a range or repeater; %s gives %s" when stamp))
             (unless (> (org-dispatch--stamp-time stamp) (float-time))
               (error "scheduled %s has already passed in the Org zone; omit scheduled to start now, or choose a later time" stamp)))
           (goto-char (point-min))
           (let ((first (re-search-forward "^\\* " nil t)))
             (goto-char (if first (match-beginning 0) (point-max)))
             (let ((end (point)))
               (skip-chars-backward "\n")
               (delete-region (point) end))
             ;; A file without any headings historically receives two newlines
             ;; even when empty. Keep queue's existing text layout.
             (unless (and first (bobp)) (insert "\n\n"))
             (let ((start (point)))
               (insert (format "* AUTO %s\n%s:PROPERTIES:\n:ID: %s\n%s\n:HOST: %s\n:JUNE_REQUEST: %s\n:JUNE_QUEUE_HASH: %s\n%s%s%s:END:\n%s"
                               title (if stamp (concat "SCHEDULED: " stamp "\n") "") id
                               (if agents (concat ":AGENTS: " (string-join agents " ")) (concat ":AGENT: " agent))
                               host request fingerprint (if dir (concat ":DIR: " dir "\n") "")
                               (if (eq share t) ":SHARE_DIR: yes\n" "")
                               (cond ((eq review :false) ":REVIEW: no\n")
                                     ((equal review "agent") ":REVIEW: agent\n")
                                     (t ""))
                               (if (string-empty-p body) "" (concat body "\n"))))
               (when first (insert "\n"))
               (goto-char start)
               (org-author--queue-result id t)))))))))

(defun org-edit-create-project ()
  "Create a metadata-only project once, keyed by its canonical destination."
  (let* ((spec (org-author--json (car (org-edit--args 1 "create-project JSON"))))
         (domain (alist-get 'domain spec))
         (project (alist-get 'project spec))
         (title (string-trim (org-dispatch--plan-line (alist-get 'title spec) "Project title")))
         (github (alist-get 'github spec))
         (dir (alist-get 'dir spec))
         (root (org-author--root (org-author--settings)))
         (directory root)
         (case-fold-search nil))
    (dolist (part (list domain project))
      (unless (and (stringp part) (string-match-p "\\`[A-Za-z0-9][A-Za-z0-9._-]*\\'" part)
                   (not (or (equal part "archive") (string-search ".sync-conflict-" part))))
        (error "domain and project must be plain directory names, not archive or conflict paths")))
    (when (and github
               (not (and (string-match-p "\\`https://github\\.com/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+\\'" github)
                         (not (string-suffix-p ".git" github)))))
      (error "github must be https://github.com/owner/repo without .git"))
    (when dir
      (unless (and (or (file-name-absolute-p dir) (string-prefix-p "~/" dir))
                   (not (seq-some (lambda (c) (string-search c dir)) '("\n" "\r" "[" "]")))
                   (file-directory-p (expand-file-name dir)))
        (error "dir is not an existing absolute or ~/ directory usable in an Org link")))
    (dolist (part (list "work" domain project))
      (setq directory (expand-file-name part directory))
      (unless (file-in-directory-p directory root) (error "Project directory leaves the Org root"))
      (make-directory directory t)
      (setq directory (file-name-as-directory (file-truename directory))))
    (let* ((path (expand-file-name (concat project ".org") directory))
           (links (delq nil (list (and dir (format "[[file:%s/][local]]" (string-remove-suffix "/" dir)))
                                  (and github (format "[[%s][GitHub]]" github)))))
           (created :false))
      (when (directory-files directory nil (concat "\\`" (regexp-quote project) "\\.sync-conflict-"))
        (error "%s has a Syncthing conflict copy beside it" path))
      (unless (or (file-exists-p path) (file-symlink-p path))
        (org-dispatch--publish-text
         path
         (concat (format "#+TITLE: %s\n#+CATEGORY: %s\n" title (substring project 0 (min 10 (length project))))
                 (when links (format "\nRepositories:\n- %s: %s\n" project (string-join links " | "))))
         nil)
        (setq created t))
      ;; Refresh discovery without starting a dispatcher. A failed discovery
      ;; leaves a complete project that a replay can discover.
      (org-dispatch--plan-target path (org-dispatch--agenda-files) root)
      (org-author--print `((file . ,(file-relative-name path root))
                           (created . ,created) (directory . ,(directory-file-name directory)))))))

(defun org-author--find (heading path)
  "As org-edit's selectors, ignoring case for the capture tools."
  (let ((found (org-edit--headings heading #'string-equal-ignore-case)))
    (unless found (error "No heading %S in %s" heading path))
    (when (cdr found) (error "%S matches several headings in %s; give its path or ID" heading path))
    (car found)))

(defun org-author--body (text level)
  (let ((case-fold-search nil)
        (body (replace-regexp-in-string "\n\\{3,\\}" "\n\n" (string-trim (or text "")))))
    (when (string-match-p (format "^\\*\\{1,%d\\}[ \t]" level) body)
      (error "The text must not contain a heading of level %d or above" level))
    (when (string-match-p "^[ \t]*\\(?:SCHEDULED\\|DEADLINE\\|CLOSED\\):" body)
      (error "Dates go in scheduled and deadline, not the text"))
    (when (string-match-p "^[ \t]*:[A-Z]+:[ \t]*$" body)
      (error "The text must not contain a drawer"))
    body))

(defun org-author--receipt (command spec)
  "The request's receipt is scoped to a command in this file."
  (concat "JUNE_AUTHOR_" (upcase (replace-regexp-in-string "-" "_" command)) "_"
          (secure-hash 'sha256 (org-author--request spec))))

(defun org-author--splice (text floor)
  "Insert TEXT at a line boundary with Org spacing, trimming blank lines down to FLOOR."
  (let ((end (point)))
    (while (and (> (line-beginning-position 0) floor)
                (save-excursion (forward-line -1) (looking-at-p "$")))
      (forward-line -1))
    (delete-region (point) end))
  (unless (or (bobp)
              (save-excursion (forward-line -1)
                              (looking-at-p "\\*+ \\|[ \t]*\\(?::END:\\|SCHEDULED:\\|DEADLINE:\\|CLOSED:\\)")))
    (insert "\n"))
  (let ((start (point)))
    (delete-region (point) (progn (while (looking-at "\n") (forward-line 1)) (point)))
    (let ((last (car (last (split-string text "\n")))))
      (insert text "\n")
      (unless (or (eobp) (string-prefix-p ":END:" last) (string-match-p "\\`\\*+ " last))
        (insert "\n")))
    start))

(defun org-author--date (keyword when)
  "Validate WHEN and return the planning change as (KEYWORD . STAMP)."
  (when (and when (not (string-empty-p when)))
    (cons keyword (org-edit--stamp when))))

(defun org-author--add-entry (todo)
  (org-author--file
   (if todo "add-task" "add-heading")
   (lambda (spec path _root)
     (let* ((receipt (org-author--receipt (if todo "task" "heading") spec))
            (fingerprint (org-author--fingerprint spec))
            (replay (org-find-property receipt))
            (scheduled (alist-get 'scheduled spec))
            (deadline (alist-get 'deadline spec))
            result)
       (if replay
           (progn
             (goto-char replay)
             (org-author--check-replay receipt fingerprint))
         (let* ((title (org-author--title spec))
                (under (alist-get 'under spec))
                (parent (and under (not (string-empty-p under)) (org-author--find under path)))
                (level (if parent (save-excursion (goto-char parent) (1+ (org-outline-level))) 1))
                (body (org-author--body (alist-get 'body spec) level))
                (dates (delq nil (list (org-author--date 'scheduled scheduled)
                                       (org-author--date 'deadline deadline))))
                (end (if parent (save-excursion (goto-char parent) (org-end-of-subtree t t) (point))
                       (point-max)))
                (floor (or parent (1- (point-min))))
                existing)
           (goto-char (or parent (point-min)))
           (when parent (forward-line 1))
           (while (and (not existing) (re-search-forward org-outline-regexp-bol end t))
             (goto-char (match-beginning 0))
             (when (and (= (org-outline-level) level)
                        (not (equal (org-get-todo-state) "DONE"))
                        (string-equal-ignore-case (org-get-heading t t t t) title))
               (setq existing (point)))
             (forward-line 1))
           (if existing
               (goto-char existing)
             (goto-char (if parent end (point-min)))
             (unless parent
               (if (re-search-forward "^\\* " nil t) (goto-char (match-beginning 0))
                 (goto-char (point-max))))
             (unless (bolp) (insert "\n"))
             (goto-char
              (org-author--splice
               (concat (make-string level ?*) " " (if todo "TODO " "") title "\n:PROPERTIES:\n"
                       (when todo (format ":ID:       %s\n:JUNE_CREATED: yes\n" (org-id-new)))
                       (format ":%s: %s\n:END:" receipt fingerprint)
                       (unless (string-empty-p body) (concat "\n" body)))
               floor))
             (setq result t))
           (dolist (date dates)
             (let ((keyword (car date)) (stamp (cdr date)))
               (when (and (eq keyword 'scheduled) (equal (org-get-todo-state) "AUTO"))
                 (error "use reschedule-task to change a queued AUTO start"))
               (funcall (if (eq keyword 'scheduled) #'org-schedule #'org-deadline) nil stamp)))
           (when existing (org-entry-put nil receipt fingerprint))))
       (org-back-to-heading t)
       `((heading . ,(string-join (org-edit--path) " / ")) (written . ,(or result :false))
         ,@(when (or (and scheduled (not (string-empty-p scheduled)))
                     (and deadline (not (string-empty-p deadline))))
             `((planning . ,(buffer-substring-no-properties
                              (point) (save-excursion (forward-line 1)
                                                      (when (looking-at-p org-planning-line-re) (forward-line 1))
                                                      (skip-chars-backward "\n")
                                                      (point)))))))))))

(defun org-edit-add-task ()
  "Publish a user's TODO and its dates together."
  (org-author--add-entry t))

(defun org-edit-add-heading ()
  "Add a plain heading once."
  (org-author--add-entry nil))

(defun org-edit-add-note ()
  "Add a note before the heading's children, once per request."
  (org-author--file
   "add-note"
   (lambda (spec path _root)
     (let* ((receipt (org-author--receipt "note" spec))
            (fingerprint (org-author--fingerprint spec))
            (replay (org-find-property receipt))
            (heading (alist-get 'heading spec))
            written)
       (if replay
           (progn
             (goto-char replay)
             (org-author--check-replay receipt fingerprint))
         (goto-char (org-author--find heading path))
         (let* ((start (point))
                (note (org-author--body (alist-get 'text spec) (org-outline-level)))
                (end (save-excursion (org-end-of-subtree t t) (point))))
           (when (string-empty-p note) (error "The note is empty"))
           (unless (string-search note (buffer-substring-no-properties start end))
             (forward-line 1)
             (if (re-search-forward org-outline-regexp-bol end t)
                 (goto-char (match-beginning 0))
               (goto-char end))
             (unless (bolp) (insert "\n"))
             (org-author--splice note start)
             (setq written t))
           (goto-char start)
           (org-entry-put nil receipt fingerprint)))
       `((heading . ,heading) (written . ,(or written :false)))))))

(provide 'org-author)
;;; org-author.el ends here

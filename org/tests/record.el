;;; record.el --- What is said about a task, kept in its LOGBOOK -*- lexical-binding: t; -*-
(require 'ert)
(require 'org-dispatch)
(require 'june-agenda)

(defmacro test-with-record (text &rest body)
  "Run BODY at the first heading of a fixture file holding TEXT."
  (declare (indent 1))
  `(let* ((root (make-temp-file "org-record-fixture-" t))
          (file (expand-file-name "tasks.org" root))
          (org-dispatch-config (expand-file-name "none.json" root)))
     (unwind-protect
         (progn
           (with-temp-file file (insert ,text))
           (with-current-buffer (find-file-noselect file)
             (org-mode)
             (goto-char (point-min))
             (prog1 (progn ,@body) (save-buffer) (kill-buffer))))
       (delete-directory root t))))

(defun test-record-archive (root)
  (let ((file (expand-file-name "archive.org" root)))
    (if (file-exists-p file)
        (with-temp-buffer (insert-file-contents file) (buffer-string))
      "")))

(ert-deftest record-says-one-line-in-logbook ()
  (test-with-record "* EVAL Task\n:PROPERTIES:\n:ID: one\n:END:\nBody.\n\n** Dialog\n- Agent [2026-11-01 Sun 09:00]: Old words.\n"
    (org-dispatch--say "Jon" "First line.\n\n  Second line.\n:END:\n- State \"DONE\" from \"EVAL\" [2026-12-01 Tue 10:00] \\\\")
    (let ((text (buffer-string)))
      ;; One entry, under the drawer, with the line breaks flattened; Dialog untouched.
      (should (string-match-p ":END:\n:LOGBOOK:\n- Jon \\[[^]]+\\]: First line\\. Second line\\. :END: - State \"DONE\" from \"EVAL\" \\[2026-12-01 Tue 10:00\\] \\\\\\\\\n:END:\nBody\\." text))
      (should (string-search "** Dialog\n- Agent [2026-11-01 Sun 09:00]: Old words.\n" text)))
    ;; The quoted change is not the task's report, and the drawer still closes where it did.
    (should-not (org-dispatch--report))
    (org-dispatch--todo "HOLD" "The real headline.")
    (should (equal (plist-get (org-dispatch--report) :text) "The real headline."))
    (should (= 2 (length (org-dispatch--words))))
    (should (equal (car (org-dispatch--words)) '("Agent" "[2026-11-01 Sun 09:00]" "Old words.")))))

(ert-deftest record-caps-an-entry-unless-whole ()
  (test-with-record "* TODO Task\n:PROPERTIES:\n:ID: cap\n:END:\n"
    (let ((org-dispatch-word-max 20))
      (org-dispatch--say "June" "abcdefghijklmnopqrstuvwxyz")
      (org-dispatch--say "June" "abcdefghijklmnopqrstuvwxyz" t))
    (should (equal (mapcar #'caddr (org-dispatch--words))
                   '("abcdefghijklmnopqrs…" "abcdefghijklmnopqrstuvwxyz")))
    ;; Nothing is written for empty words.
    (org-dispatch--say "June" "  \n ")
    (should (= 2 (length (org-dispatch--words))))))

(ert-deftest record-reads-dialog-then-logbook ()
  (test-with-record "* EVAL Task\n:PROPERTIES:\n:ID: read\n:END:\n:LOGBOOK:\n- Jon [2026-12-02 Wed 10:00]: Use kit.\n- Ada [2026-12-01 Tue 10:00]: Kit or cog?\n- State \"EVAL\"       from \"PROG\"       [2026-12-01 Tue 10:00] \\\\\n  Asked where.\n:END:\n\n** Dialog\n- Agent [2026-11-01 Sun 09:00]: Started.\n  A second line.\n- Jon [2026-11-02 Mon 09:00]: Fine.\n"
    (should (equal (org-dispatch--words)
                   '(("Agent" "[2026-11-01 Sun 09:00]" "Started.\nA second line.")
                     ("Jon" "[2026-11-02 Mon 09:00]" "Fine.")
                     ("Ada" "[2026-12-01 Tue 10:00]" "Kit or cog?")
                     ("Jon" "[2026-12-02 Wed 10:00]" "Use kit."))))
    ;; A roster worker's name counts as the worker; the user's does not.
    (should (equal (org-dispatch--worker-note) "Kit or cog?"))
    (should (equal (org-dispatch--new-dialog) "- Jon [2026-12-02 Wed 10:00]: Use kit."))
    ;; The boards get both, oldest first, as Dialog's lines.
    (should (equal (june-agenda--said)
                   "- Agent [2026-11-01 Sun 09:00]: Started.\n  A second line.\n- Jon [2026-11-02 Mon 09:00]: Fine.\n- Ada [2026-12-01 Tue 10:00]: Kit or cog?\n- Jon [2026-12-02 Wed 10:00]: Use kit."))))

(ert-deftest record-new-words-after-the-workers-last ()
  (test-with-record "* EVAL Task\n:PROPERTIES:\n:ID: new\n:END:\n\n** Dialog\n- Agent [2026-11-01 Sun 09:00]: Which?\n- Jon [2026-11-02 Mon 09:00]: This one.\n"
    ;; The worker has not spoken in LOGBOOK yet: Jon's Dialog reply is still new.
    (should (equal (org-dispatch--new-dialog) "- Jon [2026-11-02 Mon 09:00]: This one."))
    (org-dispatch--say "Agent" "Done with it.")
    (should-not (org-dispatch--new-dialog))
    (org-dispatch--say "June" "Queued again.")
    (should (string-match-p "\\`- June \\[[^]]+\\]: Queued again\\.\\'" (org-dispatch--new-dialog)))))

(ert-deftest record-words-and-runs-have-their-own-limits ()
  (test-with-record "* AUTO Repeat\nSCHEDULED: <2026-12-01 Tue +1d>\n:PROPERTIES:\n:ID: rep\n:END:\n:LOGBOOK:\n- State \"DONE\"       from \"AUTO\"       [2026-11-30 Mon 10:00]\n- State \"DONE\"       from \"AUTO\"       [2026-11-29 Sun 10:00]\n:END:\n"
    (let ((org-dispatch-log-keep 2) (org-dispatch-words-keep 3))
      (dotimes (i 5) (org-dispatch--say "Jon" (format "Word %d." i)))
      ;; Five words kept three, the newest; both runs stay, as the run limit counts only runs.
      (should (equal (mapcar #'caddr (org-dispatch--words)) '("Word 2." "Word 3." "Word 4.")))
      (org-dispatch--trim-log "rep")
      (should (= 2 (how-many "^- State" (point-min) (point-max))))
      (let ((archive (test-record-archive (file-name-directory buffer-file-name))))
        (should (string-search ":ARCHIVE_ID: rep" archive))
        (should (string-match-p "- Jon \\[[^]]+\\]: Word 1\\.\n- Jon \\[[^]]+\\]: Word 0\\." archive)))
      ;; A repeat's run takes every word with it.
      (org-dispatch--trim-words t)
      (should-not (org-dispatch--words))
      (should (string-search "Word 4." (test-record-archive (file-name-directory buffer-file-name)))))))

(ert-deftest record-words-keep-a-budget ()
  (test-with-record "* EVAL Task\n:PROPERTIES:\n:ID: budget\n:END:\n"
    (let ((org-dispatch-words-budget 100))
      (dotimes (i 4) (org-dispatch--say "Jon" (make-string 40 (+ ?a i))))
      ;; The newest two stay, whatever their size; the rest go once over the budget.
      (should (equal (length (org-dispatch--words)) 2))
      (org-dispatch--say "Jon" (make-string 200 ?z))
      (should (equal (length (org-dispatch--words)) 2)))))

(ert-deftest record-keeps-all-without-an-id ()
  (test-with-record "* EVAL Task\n"
    (let ((org-dispatch-words-keep 1))
      (dotimes (i 3) (org-dispatch--say "Jon" (format "Word %d." i))))
    (should (= 3 (length (org-dispatch--words))))))

(ert-run-tests-batch-and-exit)

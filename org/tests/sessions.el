;;; sessions.el --- An entry's agent sessions, in its :SESSIONS: drawer -*- lexical-binding: t; -*-
(require 'ert)
(require 'org-dispatch)

(defun test-sessions (text function)
  "TEXT after FUNCTION runs at its first heading, in Org mode."
  (with-temp-buffer
    (insert text)
    (org-mode)
    (goto-char (point-min))
    (funcall function)
    (buffer-string)))

(defconst test-sessions-a "- [[herdr:kit/pi:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa@t1][pi@kit/2026-12-14T1700]]")
(defconst test-sessions-b "- [[herdr:kit/claude:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb@t2][claude@kit/2026-12-14T1800]]")

(ert-deftest sessions-drawer-goes-after-the-other-drawers ()
  (let ((add (lambda () (org-dispatch--add-session test-sessions-a))))
    ;; After the property drawer and LOGBOOK, before a blank line and the body.
    (should (equal (test-sessions "* PROG A\n:PROPERTIES:\n:ID: a\n:END:\n:LOGBOOK:\n- x\n:END:\n\nBody.\n** Child\n" add)
                   (concat "* PROG A\n:PROPERTIES:\n:ID: a\n:END:\n:LOGBOOK:\n- x\n:END:\n:SESSIONS:\n" test-sessions-a "\n:END:\n\nBody.\n** Child\n")))
    ;; Under planning when there is no drawer; under a bare heading at the end of the file.
    (should (equal (test-sessions "* PROG A\nSCHEDULED: <2026-12-14 Mon>\nBody.\n" add)
                   (concat "* PROG A\nSCHEDULED: <2026-12-14 Mon>\n:SESSIONS:\n" test-sessions-a "\n:END:\nBody.\n")))
    (should (equal (test-sessions "* PROG A" add) (concat "* PROG A\n:SESSIONS:\n" test-sessions-a "\n:END:")))
    ;; Never in a child heading.
    (should (equal (test-sessions "* PROG A\n** B\n" add) (concat "* PROG A\n:SESSIONS:\n" test-sessions-a "\n:END:\n** B\n")))))

(ert-deftest sessions-drawer-collects-in-order-and-org-keeps-logbook-before-it ()
  (let ((text (test-sessions "* PROG A\n:PROPERTIES:\n:ID: a\n:END:\nBody.\n"
                             (lambda ()
                               (org-dispatch--add-session test-sessions-a)
                               (org-dispatch--add-session test-sessions-b)
                               (let ((org-log-into-drawer t))
                                 (goto-char (org-log-beginning t))
                                 (insert "- State \"LOOK\"       from \"PROG\"       [2026-12-14 Mon 18:00]\n"))))))
    (should (equal text (concat "* PROG A\n:PROPERTIES:\n:ID: a\n:END:\n:LOGBOOK:\n- State \"LOOK\"       from \"PROG\"       [2026-12-14 Mon 18:00]\n:END:\n:SESSIONS:\n"
                                test-sessions-a "\n" test-sessions-b "\n:END:\nBody.\n")))))

(ert-deftest sessions-drawer-is-the-entrys-own-and-goes-whole ()
  (let ((text (concat "* PROG A\n:SESSIONS:\n" test-sessions-a "\n:END:\nBody.\n** B\n:SESSIONS:\n" test-sessions-b "\n:END:\n")))
    (test-sessions text (lambda ()
                          (should (equal (org-dispatch--sessions-text) (concat ":SESSIONS:\n" test-sessions-a "\n")))
                          (re-search-forward "^\\*\\* B")
                          (should (string-search "claude" (org-dispatch--sessions-text)))))
    ;; A heading with neither drawer: nil, and nothing to remove.
    (test-sessions "* PROG A\nBody.\n** B\n:SESSIONS:\n- x\n:END:\n"
                   (lambda () (should-not (org-dispatch--sessions-bounds))))
    (should (equal (test-sessions text #'org-dispatch--remove-sessions)
                   (concat "* PROG A\nBody.\n** B\n:SESSIONS:\n" test-sessions-b "\n:END:\n")))
    (should (equal (test-sessions (concat "* PROG A\n:SESSIONS:\n" test-sessions-a "\n:END:") #'org-dispatch--remove-sessions)
                   "* PROG A\n"))))

(ert-run-tests-batch-and-exit)

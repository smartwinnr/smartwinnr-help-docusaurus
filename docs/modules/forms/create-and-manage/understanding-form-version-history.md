---
id: understanding-form-version-history
title: "Understanding form version history"
description: "See every form version, compare changes, and trace which version each submission used."
slug: understanding-form-version-history
sidebar_position: 261
last_update:
  date: 2026-12-19
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [forms]
draft: true
---
{/* release-draft: tag=v3.61.24 issue=10155 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10155 rev=ec1e6eea8263 */}
{/* release-draft: tag=v3.61.20 issue=10124 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10124 rev=f476c39c7c72 */}
{/* release-update: issue=10155 summary="These edits clarify how form version history records the first edit, what the change details show, and how edited submissions and changed quiz attempts are labeled." */}
{/* release-update: issue=10124 summary="New article" */}

> **At a glance** - Form version history helps you track what a form looked like at each point in time. You can open any saved version, review what changed, and see which submissions used it.

Forms can change while people are still submitting them. Version history gives you a record of each saved version, along with the submissions tied to that version.

Use it when you need to compare form changes, review a disputed submission, or answer an audit question with confidence.

## When to use this

Use form version history when you need to:

- Check what a form contained when someone submitted it
- Compare one version of a form with another
- Review changes to fields, logic, or approval flow
- Trace submissions back to the version they used

## Steps

### 1. Open the form
Go to **Editor > Forms > View All Forms** and open the form you want to review.

### 2. Open version history
Open the actions menu next to **Edit**, then select **Version History**.

### 3. Review a version
Select **View** on any version to open it as it was saved. You can review its settings, sections, fields, options, and points.

![Version History shows saved versions and lets you open one to review its settings and fields](/img/helpscout/authored/form-version-history-view.png)

### 4. Check what changed
Select **Changes** to see what changed in that version.

The **What Changed** column lists the fields that changed in each version, and **Changes** shows the before and after values. Field labels appear instead of internal keys.

### 5. Review submissions for a version
Select the number under **Submissions** to see who submitted against that version.

### 6. Check a submission's version
Open **View Analytics** from the same actions menu. In **Submissions**, use the **Form Version** column to see which version each submission used.

You can also find the same value in the **Form Version** column in the **Download Report** Excel file.

## Things to know

:::note
A form starts with version 1.0 at its first edit, and the first edit is recorded as a change. Submissions made before version tracking began show **Not recorded**.
:::

:::note
Some form details are not versioned, including dates, reminders, notifications, assigned users, and the approver list for manager-based approvals.
:::

:::note
Version history is available from the form view page. If you do not see it, contact SmartWinnr support.
:::

:::note
If you edit a form submission after the form changes, the submission keeps the version it was created on and records the version of the edit.
:::

:::note
If a submission is edited after a form change, **Last Updated On** shows **Edited on vX** on the version's **Submissions** page.
:::

:::note
If a quiz attempt is graded on a question that changes during the attempt, the attempt is flagged on the **Attempts** page, in **Quiz Dashboard** submissions, and on the question editor.
:::
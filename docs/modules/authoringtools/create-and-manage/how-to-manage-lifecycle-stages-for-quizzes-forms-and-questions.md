---
id: how-to-manage-lifecycle-stages-for-quizzes-forms-and-questions
title: "How to manage lifecycle stages for quizzes, forms, and questions"
description: "Set up lifecycle stages for quizzes, forms, and questions, then review, publish, and track versions."
slug: how-to-manage-lifecycle-stages-for-quizzes-forms-and-questions
sidebar_position: 30
last_update:
  date: 2026-12-16
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [quiz, forms, settings]
draft: true
---
{/* release-draft: tag=v3.61.21 issue=10132 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10132 rev=229baf1a1446 */}
{/* release-update: issue=10132 summary="New article" */}

> **At a glance** - Use lifecycle stages to review content before learners see it. You can move quizzes, forms, and questions through review, release, and retirement stages.

Quizzes, forms, and questions can follow a lifecycle that you define in **Company Settings > Lifecycle Stages**. That lets you review content before it reaches learners, release it when it is ready, and keep a history of each stage change.

You can also check which version a learner saw from the quiz attempt history and the attempt-wise report.

## When to use this

Use lifecycle stages when you want content to pass through review before learners can access it.

- You need a review step before publishing quizzes, forms, or questions.
- You want to see the current stage on list pages and item views.
- You need a history of stage changes for a quiz, form, or question.
- You want to check which quiz version a learner attempted.

## Steps

### 1. Open lifecycle settings
Go to **Company Settings > Lifecycle Stages** and choose **Quizzes**, **Forms**, or **Questions**.

Set up the stages, approvers, and the released stage for that content type.

![Company Settings > Lifecycle Stages with content types and stage setup](/img/helpscout/authored/lifecycle-stages-settings.png)

### 2. Move content through review
Open a quiz, form, or question, then open the menu at the top right and select **Lifecycle**.

Choose **Submit for In Review** to send it into review. An approver can then choose **Approve** or **Request changes**. When the content is ready, choose **Move to Published** to release it.

![Top-right menu with Lifecycle actions for a quiz, form, or question](/img/helpscout/authored/lifecycle-menu-actions.png)

### 3. Check the current stage
Open any list or item view to see the stage under the item name.

Open the **Lifecycle** item in the menu to see the stage chain, the next move, and the full history.

![Lifecycle page showing stage chain, next move, and history](/img/helpscout/authored/lifecycle-history-page.png)

### 4. Review quiz versions
Open the quiz menu, then select **Version History**.

In the attempts list, use the number under **Attempts** to review the version a learner took. In the attempt-wise report, read the **Quiz Version** column. The quiz version attempts list labels the date as **Began On**.

![Quiz version history with attempts and version details](/img/helpscout/authored/quiz-version-history.png)

## Things to know

:::note
If your site does not use lifecycle stages for a content type, that content keeps its current behavior.
:::

:::note
Content that already exists is treated as released.
:::

:::note
Edits to released content stay live without a new review cycle.
:::

:::note
Questions that are not released cannot be added to quizzes, duplicated quizzes, or SmartPaths.
:::

:::note
Content that is not released stays hidden from learners in places such as **My Quizzes**, home and chat lists, join links, competitions, SmartPaths, and form submission.
:::

:::note
Assignments made before release are held until the content is released.
:::

:::note
A quiz version on an attempt is a label. Learners still see the quiz as it exists at the time of the attempt.
:::

:::note
If you use a saved column layout for the attempt-wise report, make sure **Quiz Version** is included.
:::
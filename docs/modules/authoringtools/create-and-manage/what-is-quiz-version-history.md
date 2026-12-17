---
id: what-is-quiz-version-history
title: "What is quiz version history"
description: "See every quiz version, compare changes, and track which learners took each version."
slug: what-is-quiz-version-history
sidebar_position: 20
last_update:
  date: 2026-12-16
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [quiz, reports, settings]
draft: true
---
{/* release-draft: tag=v3.61.20 issue=10123 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10123 rev=ad75cf517e3a */}
{/* release-update: issue=10123 summary="New article" */}

Quiz version history keeps a read-only record of each published quiz version and its questions. It helps you see what a quiz looked like when a learner took it, which changes created each version, and who attempted it.

Use it when quizzes can change while learners are still taking them. It gives you a clear record for score disputes, audits, and review.

## When to use this

Use quiz version history when you need to:

- Check the exact quiz content a learner saw during an attempt
- Review what changed between quiz versions
- Find which learners took a specific version
- Confirm the version attached to a submission in the dashboard

## Before you start

You need a quiz in the current quiz engine.

## Steps

### 1. Open the quiz
Go to **Editor > Quizzes** and open the quiz you want to review.

### 2. Open version history
Open the actions menu next to **Edit**, then select **Version History** under **Content**.

![Open Version History from the quiz actions menu](<image url>)

### 3. Review a version
Select **View** on any version to see the quiz as it was published, including its settings and questions.

### 4. Check what changed
Select **Changes** to see what changed in that version.

### 5. See who took it
Use the number under **Attempts** to see which learners took that version.

### 6. Find a learner's version
Open **Over All Dashboards > Quiz Dashboard > Participation** and review the **Quiz Version** column in **Submissions**.

## Things to know

:::note
Each learner attempt keeps the version it started on, even if you edit the quiz later.
:::

:::note
The **Quiz Dashboard** submissions table and its CSV include a **Quiz Version** column.
:::

:::note
Legacy-engine quizzes and historical uploads do not use version history.
:::

:::note
If version history is not visible for your quiz, contact SmartWinnr support.
:::
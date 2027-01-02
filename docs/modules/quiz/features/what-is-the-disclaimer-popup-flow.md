---
id: what-is-disclaimer-popup-flow
title: "What is the disclaimer popup flow"
description: "See how disclaimer popups prepare a quiz instance before the learner agrees, so the play page opens normally."
slug: what-is-disclaimer-popup-flow
sidebar_position: 293
last_update:
  date: 2026-12-19
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [quiz]
draft: true
---
{/* release-draft: tag=v3.61.25 issue=10068 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10068 rev=54a025472b1f */}
{/* release-update: issue=10068 summary="New article" */}

When a quiz uses a disclaimer popup, the learner sees the popup on the home page before the play page opens. While the popup is visible, SmartWinnr prepares the quiz instance in the background. That keeps the play page from loading blank and lets the learner continue smoothly after agreeing.

## When to use this

Use this flow when you want learners to accept a disclaimer before starting a quiz.

- The quiz should show a disclaimer before the learner enters the play page.
- You want the quiz instance ready as soon as the learner agrees.
- You want the play page to open without a blank screen.
- You want learners who disagree to stay on the home page.

## How it works

### 1. Start the quiz
The learner clicks **Start Quiz** on the home page.

If the quiz uses a disclaimer popup, the popup appears before the quiz begins.

### 2. Review the disclaimer
The learner reads the disclaimer while the popup stays open.

During this time, SmartWinnr prepares the quiz instance in the background.

### 3. Choose **Agree** or **Disagree**
If the learner clicks **Agree**, SmartWinnr records acceptance and opens the play page.

The quiz instance is already ready, so the play page loads normally.

If the learner clicks **Disagree**, SmartWinnr records the rejection and keeps the learner on the home page.

## Things to know

:::note
This flow runs only for quizzes that use a popup disclaimer.
:::

:::note
Quizzes without a disclaimer follow the standard start flow.
:::
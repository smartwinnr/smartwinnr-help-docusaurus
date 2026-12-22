---
id: understanding-quiz-search
title: "What is quiz search"
description: "Learn how quiz search works, how to reindex quiz results, and what happens when search services are unavailable."
slug: understanding-quiz-search
sidebar_position: 303
last_update:
  date: 2026-12-22
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [quiz, settings, admin, troubleshooting]
draft: true
---
{/* release-draft: tag=v3.61.29 issue=10118 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10118 rev=28da6d81416b */}
{/* release-update: issue=10118 summary="New article" */}

Quiz search helps you find quizzes from the quiz list page and the Quiz Analytics page. It matches full quiz names more accurately and keeps search working even when the search service is unavailable.

You can also rebuild quiz search data from the page when search results need a refresh. The rebuild runs in the background and lets you choose between a quick repair and a full rebuild.

## When to use this

Use quiz search when you need to find a quiz by name or review quiz records quickly.

- Search for a quiz with a full name or several words.
- Refresh search results after quiz details change.
- Repair search data when some quizzes do not appear in results.
- Keep searching when the search service is temporarily unavailable.

## Steps

### 1. Open the quiz list page
Go to the quiz list page and use the search box to find quizzes by name. Search now returns quizzes that match all words in your query, which helps narrow results.

### 2. Rebuild quiz search data
On the Quiz Analytics page, open the top-right hamburger menu and select **Reindex Quiz Search** if you see it. In the modal, choose **Only quizzes not currently indexed** for a quick repair or **All quizzes** for a full rebuild.

The rebuild runs in the background, so you can keep working while it finishes.

## Things to know

:::note
If **Reindex Quiz Search** is not visible, it may not be available in your environment. Contact SmartWinnr support if you need it.
:::

:::note
If the search service is unavailable, quiz search falls back to database search automatically.
:::
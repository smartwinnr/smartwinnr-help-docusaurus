---
id: how-to-create-numeric-type-questions
title: "How to create Number answer questions"
description: "Create a Number answer question by defining a correct answer and an allowable error margin for assessing precise numerical responses."
slug: how-to-create-numeric-type-questions
sidebar_position: 999
last_update:
  date: 2027-01-02
  author: Aswani TK
customProps:
  roles: []
  privilege: quiz
tags: ["quiz"]
draft: false
---

> **At a glance** - Create a Number answer question by defining a correct answer and an allowable error margin. Use it when learners must answer with a precise numeric value.

A **Number answer** question lets you define a correct numeric answer and an allowable **error margin**. The margin sets the range of acceptable answers that still count as correct.

## When to use this

Use Number answer questions when you want to assess learners on exact numerical values. This works well for:

- Math-related assessments.
- Scenarios where precise measurements are required.
- Questions that allow for slight variations in answers.

## Steps

### 1. Navigate to the Question Bank

Go to **EDITOR > LEARNING AND KNOWLEDGE > Questions and Quizzes > Question Bank**.

### 2. Add a new question

Click **'Add question'** in the top-right corner.

![Adding a new question](/img/helpscout/authored/how-to-create-numeric-type-questions-mye2wvvm.png)

### 3. Select the question template

On the **'Add Question'** page, select **‘Numeric answer’** as the Question Template.

![number answer template](/img/helpscout/authored/how-to-create-numeric-type-questions-mycwej0j.png)

In the Question Template, you have four question steps to fill in.

### 4. Fill in the basics

Here you can fill in all the basic details, like Business Unit, Use as, Question tags, and Resource tags.

![basic settings](/img/helpscout/authored/how-to-create-numeric-type-questions-mycwfpfx.png)

**Business Unit:** Editors in this business unit can find this question and add it to quizzes. It cannot be changed after the question is created.

**Use as:** The question can be used as both a quiz question or a live poll question. A live poll question needs no correct answer. A quiz question needs at least one.

**Question tags:** In SmartWinnr, every question requires at least one category and tag. Categories are predefined by your administrator. You can select one or more category-tag combinations that best define a question.

**Resource tags:** Extra details your organization records for each question, used to find it in the Question Bank.

Click **"Next: Question and answers"** to go to the next section, or click **"Question and answers"** from the options in the left-hand section.

### 5. Add the question and answers

![adding question](/img/helpscout/authored/how-to-create-numeric-type-questions-mycwoz0e.png)

Enter your question in the **‘Question’** field.

**Add Translation:** You can create the question in a different language. By default, the question is created in English. If you want to make the question in another language as well, add the language by clicking **"Add Translation"** in the top-right corner of this section. It opens the following popup:

![adding traslations](/img/helpscout/authored/understanding-fill-in-the-blank-questions-myb9kszt.png)

Choose the language you want to add the translations to, and add the translations in the corresponding question text area.

![defining answer options](/img/helpscout/authored/how-to-create-numeric-type-questions-mycwndlo.png)

**Number:** Enter the appropriate options for the question in the **‘options’** fields. Click **"Add answer"** to add more options.

**Allowed Margin:** Provide the correct numeric value and specify the Error Margin. For example, if the correct answer is 50 and the error margin is 1, responses between 49 and 51 are considered correct.

**Score (% of points):** Define the score percentage for that range. For instance, setting a grade of 100 awards full points for responses within the error margin.

**Feedback for this (optional):** This is the feedback or justification for the given answer option.

Click **"Next: Scoring"** to move to the next page, or click **“Scoring”** from the options in the left-hand section.

### 6. Set the scoring

![scoring page](/img/helpscout/authored/how-to-create-numeric-type-questions-myczcwms.png)

**Points:** Add the total score for the question here.

**Score each answer:**

1. When on: Each option carries its own score, from 0 to 100 percent of the points. When a user selects an option, the system awards the corresponding percentage of the total points for that question, even if the selected answer is not the fully correct answer.

2. When off: Only the correct answer earns points.

For example, the section below shows where you add the score percentage for each answer option. Users get a score for their selected option if **Score each answer** is enabled.

![score for each answer](/img/helpscout/authored/how-to-create-numeric-type-questions-myczgxq6.png)

Click **"Next:Feedback"** to move to the next section, or click **“Feedback”** from the options in the left-hand section.

### 7. Add feedback

![feedback](/img/helpscout/authored/how-to-create-numeric-type-questions-myczkwgi.png)

**When the answer is correct** appears to users who answer the question correctly.

**Notes for reviewers** appear when reviewers check or score answers. Learners also see them on the review page after they finish the quiz.

Once you have filled in the required details of the question, click **'SAVE'** to save the question.

## Things to know

### Note on copying questions from Microsoft Word

Microsoft Word adds certain hidden characters and markups to every document. If you directly copy text from a Word document, these hidden artifacts can create problems, especially on mobile devices. To avoid this issue, if you are copying any question from a Word document, follow these steps:

1. Copy the text from the Word document into Notepad. This removes all hidden markups.
2. Then copy the text from Notepad into SmartWinnr → Question box.

## Question content

Questions can include plain text, videos, images, hyperlinks, and audio to improve clarity, engagement, and learning effectiveness. The following are the different content options available for questions:

- **Text** - If it's just a text question, you can simply write it in the box.
- **Videos** - You can pose a question through a video as well. Choose videos of products, product demonstrations, customer feedback, or customer stories, and ask questions based on them. Click the video icon. You can add your own videos to the question or videos from YouTube, Box, and Brainshark.

  [Learn how to add different videos to a question](/modules/quiz/features/how-to-add-a-video-to-a-question)

- **Images** - Images or pictures can be sent with a question by clicking the image icon. Then click **'Choose File'** to select the required files from the computer.

  [Learn how to add an image to the question](/modules/quiz/features/how-to-add-an-image-to-the-question)

- **Links** - You can also insert a link with the question by clicking the links icon.

  [Learn how to embed a link into the question](/modules/quiz/features/how-to-embed-a-link-into-the-question)

- **Audio** - You can also send an audio file with the question by clicking the Audio icon.

  [Learn how to embed an audio file into a question](/modules/quiz/features/how-to-add-an-audio-file-to-a-question)

## How Learners See the Question

This is an example of how participants see the Numeric question in the user view.

![Example of Numeric question for participants](/img/helpscout/authored/how-to-create-numeric-type-questions-mqvwtetv.png)
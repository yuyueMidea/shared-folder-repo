import ChoiceQuestion from './ChoiceQuestion.vue';
import TextQuestion from './TextQuestion.vue';
import NumberQuestion from './NumberQuestion.vue';
import RatingQuestion from './RatingQuestion.vue';
import DateQuestion from './DateQuestion.vue';
import MatrixQuestion from './MatrixQuestion.vue';

/** 题型 → 填写组件。新增题型 = 新增一个组件并登记在这里。 */
export const questionComponents = {
  single_choice: ChoiceQuestion,
  dropdown: ChoiceQuestion,
  multi_choice: ChoiceQuestion,
  text: TextQuestion,
  number: NumberQuestion,
  rating: RatingQuestion,
  date: DateQuestion,
  matrix_single: MatrixQuestion,
};
